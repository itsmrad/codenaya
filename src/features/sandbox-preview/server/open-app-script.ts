/**
 * Plain JavaScript that runs in the sandbox's own Node, with no package of its
 * own. Strings, not functions, so our bundler can't change what is sent.
 */

/**
 * A browser driven over the DevTools protocol. It talks through the browser's
 * pipe (file descriptors 3 and 4) rather than a port, so the page it opens can't
 * reach it. `openPage` returns `send`, for more than looking: clicks, typing or a
 * screenshot are further protocol calls on the same page.
 */
export const BROWSER_SOURCE = String.raw`
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clip = (value, max) => String(value == null ? "" : value).slice(0, max);

/** JSON messages over two streams, each ended by a NUL character. */
const connectDevtools = (input, output, timeoutMs = 10000) => {
  const waiting = new Map();
  const listeners = [];
  let lastId = 0;
  let buffered = "";
  output.setEncoding("utf8");
  output.on("data", (chunk) => {
    const messages = (buffered + chunk).split("\0");
    buffered = messages.pop();
    for (const text of messages) {
      const message = JSON.parse(text);
      const call = waiting.get(message.id);
      if (!call) {
        if (message.method) listeners.forEach((listener) => listener(message));
        continue;
      }
      waiting.delete(message.id);
      clearTimeout(call.timer);
      if (message.error) call.reject(new Error(call.method + ": " + message.error.message));
      else call.resolve(message.result);
    }
  });
  output.on("close", () => {
    for (const call of waiting.values()) call.reject(new Error("The browser closed"));
  });
  output.on("error", () => {});
  input.on("error", () => {});
  return {
    listen: (listener) => listeners.push(listener),
    send: (method, params, sessionId) => new Promise((resolve, reject) => {
      const id = ++lastId;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(method + " timed out"));
      }, timeoutMs);
      waiting.set(id, { method, resolve, reject, timer });
      input.write(JSON.stringify({ id, method, params: params || {}, sessionId }) + "\0");
    }),
  };
};

const findBrowser = () => {
  const { accessSync, constants } = require("node:fs");
  for (const name of ["chromium", "chromium-browser", "google-chrome"]) {
    for (const dir of (process.env.PATH || "").split(":").filter(Boolean)) {
      try {
        accessSync(dir + "/" + name, constants.X_OK);
        return dir + "/" + name;
      } catch { /* Not here. */ }
    }
  }
  return null;
};

/** The start function spawns a process that the caller stops; the page is the project's own, in its own sandbox. */
const launchBrowser = (start, binary, profile) => {
  const child = start(binary, [
    "--headless=new", "--no-sandbox", "--remote-debugging-pipe", "--user-data-dir=" + profile,
    "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-background-networking",
    "--disable-dev-shm-usage", "--enable-unsafe-swiftshader", "--mute-audio", "--window-size=1280,800", "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
  return connectDevtools(child.stdio[3], child.stdio[4]);
};

/** Runs in the page: whether a visitor sees anything; null once the page is another site's. */
const showsSomething = (origin) => {
  if (location.origin !== origin) return null;
  const body = document.body;
  if (!body) return false;
  if (body.innerText.trim()) return true;
  return [...body.querySelectorAll("*")].slice(0, 3000).some((element) => {
    const box = element.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return false;
    if (/^(img|svg|canvas|video|iframe|input|button|textarea|select|object|embed)$/i.test(element.tagName)) return true;
    const style = getComputedStyle(element);
    return Boolean(element.shadowRoot) || style.backgroundImage !== "none" ||
      !/^(transparent|rgba\(\d+, \d+, \d+, 0\))$/.test(style.backgroundColor);
  });
};

/** Opens the address in a new tab and waits until it shows something and has settled. */
const openPage = async (browser, url, { loadMs = 10000, blankMs = 5000, settleMs = 1000 } = {}) => {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  const origin = new URL(url).origin;
  const assets = new Map();
  let exceptions = [];
  const failedAssets = [];
  let loaded;
  const load = new Promise((resolve) => { loaded = resolve; });
  browser.listen(({ method, params, sessionId: from }) => {
    if (from !== sessionId) return;
    if (method === "Page.loadEventFired") loaded();
    // An open dialog would hold the page, and every call to it.
    if (method === "Page.javascriptDialogOpening") send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
    if (method === "Runtime.exceptionThrown") {
      const { exceptionId, text, url: at, stackTrace, exception = {} } = params.exceptionDetails;
      const frame = stackTrace && stackTrace.callFrames[0];
      const message = exception.description || (exception.value === undefined ? text : text + " " + JSON.stringify(exception.value));
      if (exceptions.length < 5) exceptions.push({ id: exceptionId, text: clip(message, 1500), url: clip(at || (frame && frame.url), 300) });
    }
    // A rejection that was handled after all.
    if (method === "Runtime.exceptionRevoked") exceptions = exceptions.filter(({ id }) => id !== params.exceptionId);
    if (method === "Network.requestWillBeSent" && /^(Script|Stylesheet)$/.test(params.type) && params.request.url.startsWith(origin + "/")) {
      assets.set(params.requestId, params.request.url);
    }
    const asset = params && assets.get(params.requestId);
    const failure = !asset ? "" : method === "Network.responseReceived" && params.response.status >= 400 ? "HTTP " + params.response.status
      : method === "Network.loadingFailed" && !params.canceled ? params.errorText : "";
    if (failure && failedAssets.length < 5) failedAssets.push(clip(asset, 300) + " (" + clip(failure, 100) + ")");
  });
  await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Network.enable")]);
  const { errorText } = await send("Page.navigate", { url });
  if (errorText) throw new Error(errorText);
  await Promise.race([load, sleep(loadMs)]);
  const look = async () => {
    try {
      const { result } = await send("Runtime.evaluate", {
        expression: "(" + showsSomething + ")(" + JSON.stringify(origin) + ")", returnByValue: true,
      });
      return typeof result.value === "boolean" ? result.value : null;
    } catch {
      return null; // Between two pages, or a page too busy to answer.
    }
  };
  const until = Date.now() + blankMs;
  let visible = await look();
  while (!visible && Date.now() < until) {
    await sleep(500);
    visible = await look();
  }
  await sleep(settleMs);
  return { send, report: () => ({ visible, failedAssets, exceptions: exceptions.map(({ text, url: at }) => ({ text, url: at })) }) };
};
`;

/**
 * Serves the build on a free local port, asks for `/`, then opens it when there
 * is a browser. Prints one JSON line (see `probeSchema` in open-app.ts) and kills
 * everything it started, by its own deadline at the latest.
 */
export const OPEN_APP_SOURCE = String.raw`
const openApp = async ({ serve, budgetMs, profile }) => {
  const { spawn } = require("node:child_process");
  const { createServer } = require("node:net");
  const result = {};
  const groups = [];
  let log = "";
  // Each in its own process group, so its children go with it.
  const start = (command, args, options) => {
    const child = spawn(command, args, Object.assign({ detached: true }, options));
    child.on("error", () => {});
    if (child.pid) groups.push(child.pid);
    return child;
  };
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    for (const pid of groups) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch { /* Already gone. */ }
    }
    if (!(result.status < 500)) result.log = log;
    process.stdout.write(JSON.stringify(result) + "\n", () => process.exit(0));
  };
  setTimeout(finish, budgetMs);
  process.on("uncaughtException", finish);
  try {
    const port = await new Promise((resolve, reject) => {
      const free = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
        const { port } = free.address();
        free.close(() => resolve(port));
      });
    });
    const url = "http://127.0.0.1:" + port + "/";
    const server = start("sh", ["-c", serve], {
      stdio: ["ignore", "pipe", "pipe"], env: Object.assign({}, process.env, { HOST: "127.0.0.1", PORT: String(port), NEXT_TELEMETRY_DISABLED: "1" }),
    });
    for (const stream of [server.stdout, server.stderr]) {
      stream.setEncoding("utf8").on("data", (chunk) => { log = (log + chunk).slice(-4000); });
    }
    let exited = false;
    server.on("exit", () => { exited = true; });

    /** The status of the first page, after the app's own redirects; another site's is not asked. */
    const ask = async () => {
      let at = url;
      for (let hop = 0; ; hop++) {
        const response = await fetch(at, { redirect: "manual", headers: { accept: "text/html" }, signal: AbortSignal.timeout(8000) });
        if (response.body) await response.body.cancel();
        const next = response.status >= 300 && response.status < 400 && response.headers.get("location");
        const target = next && new URL(next, at);
        if (!target || target.origin !== new URL(url).origin || hop === 5) return response.status;
        at = target.href;
      }
    };
    const until = Date.now() + budgetMs / 2;
    while (result.status === undefined && !exited && Date.now() < until) {
      await sleep(250);
      result.status = await ask().catch(() => undefined);
    }
    // Asked twice: a server can fail its first request while it still warms up.
    if (result.status >= 500) {
      await sleep(1000);
      result.status = await ask().catch(() => result.status);
    }
    const binary = result.status < 400 && findBrowser();
    if (binary) result.page = (await openPage(launchBrowser(start, binary, profile), url)).report();
  } catch { /* What is missing from the result was not seen. */ }
  finish();
};
`;
