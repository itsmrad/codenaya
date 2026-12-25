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

/** Runs in the page: what the screen of an error boundary says, which keeps a crash from showing up as one. */
const errorScreen = () => {
  const heading = document.querySelector("[role=alert] h1");
  return heading && heading.closest("[role=alert]").innerText.replace(/\s+/g, " ").trim();
};

/** Opens the address in a new tab, of its own context when one is given, and waits until it shows something and has settled. */
const openPage = async (browser, url, { loadMs = 10000, blankMs = 5000, settleMs = 1000, browserContextId, prepare } = {}) => {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  const origin = new URL(url).origin;
  const assets = new Map();
  let exceptions = [];
  const failedAssets = [];
  // Errors the page only logged: React does so for one that a boundary caught.
  const logged = [];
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
    if (method === "Runtime.consoleAPICalled" && params.type === "error") {
      const error = params.args.find(({ subtype }) => subtype === "error");
      const frame = params.stackTrace && params.stackTrace.callFrames[0];
      if (error && logged.length < 5) logged.push({ text: clip(error.description, 1500), url: clip(frame && frame.url, 300) });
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
  if (prepare) await prepare(send);
  const { errorText } = await send("Page.navigate", { url });
  if (errorText) throw new Error(errorText);
  await Promise.race([load, sleep(loadMs)]);
  const ask = async (question) => {
    try {
      return (await send("Runtime.evaluate", { expression: "(" + question + ")(" + JSON.stringify(origin) + ")", returnByValue: true })).result.value;
    } catch {
      return undefined; // Between two pages, or a page too busy to answer.
    }
  };
  const look = async () => {
    const shown = await ask(showsSomething);
    return typeof shown === "boolean" ? shown : null;
  };
  const until = Date.now() + blankMs;
  let visible = await look();
  while (!visible && Date.now() < until) {
    await sleep(500);
    visible = await look();
  }
  await sleep(settleMs);
  const screen = await ask(errorScreen);
  return {
    send, ask,
    close: () => browser.send("Target.closeTarget", { targetId }).catch(() => {}),
    report: () => ({
      visible, failedAssets, exceptions: exceptions.map(({ text, url: at }) => ({ text, url: at })),
      logged: logged.length ? logged : undefined, errorScreen: screen && typeof screen === "string" ? clip(screen, 500) : undefined,
    }),
  };
};
`;

/** The pages the first page links to, opened one after the other to see that each works. */
export const LINKED_PAGES_SOURCE = String.raw`
const MAX_LINKED_PAGES = 5;

/** Runs in the page: the paths it links to, without what a link could end or delete. */
const linkedPaths = (origin) => {
  const own = (path) => path.replace(/\/+$/, "") || "/";
  const paths = location.origin !== origin ? [] : [...document.querySelectorAll("a[href]")]
    .filter((link) => link.origin === origin && !link.search && !link.hash && !link.hasAttribute("download") &&
      !/(?:sign|log)[-_ ]?(?:out|off)|delete|remove|cancel|unsubscribe|reset/i.test(link.pathname + " " + link.innerText))
    .map((link) => own(link.pathname))
    .filter((path) => path.length <= 200 && path !== "/" && path !== own(location.pathname) && !/^\/api\/|\.\w+$/.test(path));
  return [...new Set(paths)];
};

/** Fills in the page of each link as it goes, so a run cut short keeps what it saw. */
const openLinkedPages = async (browser, url, links, until, limits = { loadMs: 3000, blankMs: 2000, settleMs: 500 }) => {
  for (const link of links) {
    if (until - Date.now() < 2000) return;
    const page = await openPage(browser, new URL(link.path, url).href, limits).catch(() => undefined);
    if (!page) continue;
    link.page = page.report();
    await page.close();
  }
};
`;

/**
 * Uses an opened page as a visitor would: finds a control by the words on it,
 * clicks, types or presses Enter with real input events, chooses from a select box,
 * or looks for a text. Stops at the first
 * step that does not work, as the next ones build on it.
 */
export const TRY_STEPS_SOURCE = String.raw`
/** Runs in the page: whether the step can be done now, and where to click. Focuses a field to type or press Enter in, and chooses the option itself. */
const prepareStep = (origin, { action, target, text: choice }) => {
  if (location.origin !== origin) return { problem: "left" };
  const tidy = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const same = (value) => tidy(value).toLowerCase();
  const wanted = same(target);
  if (action === "look") {
    const text = tidy(document.body && document.body.innerText);
    return same(text).includes(wanted) ? { saw: text } : { problem: "missing", saw: text };
  }
  const isButton = (element) => /^(button|submit|reset)$/.test(element.type || "");
  const names = (element) => [
    element.getAttribute("aria-label"),
    ...(element.getAttribute("aria-labelledby") || "").split(" ").map((id) => (document.getElementById(id) || {}).textContent),
    ...[...(element.labels || [])].map((label) => label.innerText),
    element.innerText, element.placeholder, isButton(element) && element.value, element.title, element.name,
    ...[...element.querySelectorAll("img[alt], svg title")].map((image) => image.alt || image.textContent),
  ].map(tidy).filter(Boolean);
  const controls = [...document.querySelectorAll(action === "choose" ? "select" : action === "type" || action === "enter"
    ? "input:not([type=hidden]), textarea, [contenteditable=true], [contenteditable='']"
    : "a, button, input, select, textarea, summary, label, [onclick], [role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=radio], [role=option]",
  )].slice(0, 2000).filter((element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== "hidden";
  });
  const element = controls.find((control) => names(control).some((name) => same(name) === wanted)) ||
    controls.find((control) => names(control).some((name) => same(name).includes(wanted)));
  if (!element) return { problem: "missing", saw: controls.slice(0, 30).map((control) => names(control)[0]).filter(Boolean).join(" | ") };
  if (element.disabled) return { problem: "disabled" };
  element.scrollIntoView({ block: "center", behavior: "instant" });
  if (action === "type" || action === "enter") {
    element.focus();
    if (action === "type" && element.select) element.select();
    return {};
  }
  if (action === "choose") {
    const options = [...element.options].filter((option) => !option.disabled);
    const option = options.find(({ text }) => same(text) === same(choice)) ||
      options.find(({ text }) => same(choice) && same(text).includes(same(choice)));
    if (!option) return { problem: "option", saw: options.slice(0, 30).map(({ text }) => tidy(text)).join(" | ") };
    // Its list opens outside the page, where no click reaches it, so the events of a choice are sent here.
    option.selected = true;
    for (const type of ["input", "change"]) element.dispatchEvent(new Event(type, { bubbles: true }));
    return {};
  }
  const box = element.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const top = document.elementFromPoint(x, y);
  return top && !element.contains(top) && !top.contains(element) ? { problem: "covered" } : { x, y };
};

/** Runs in the page: whether the field took anything. */
const fieldIsFilled = () => {
  const field = document.activeElement;
  return Boolean(field && (field.value || field.innerText || "").trim());
};

/** Adds each step's outcome to the tried list as it goes, so a run cut short keeps what it saw. */
const trySteps = async (send, origin, steps, tried, { waitMs = 4000, settleMs = 500 } = {}) => {
  const ask = async (expression) => {
    try {
      return (await send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
    } catch {
      return undefined; // Between two pages, or a page too busy to answer.
    }
  };
  for (const step of steps) {
    const until = Date.now() + waitMs;
    const prepare = async () => (await ask("(" + prepareStep + ")(" + JSON.stringify(origin) + "," + JSON.stringify(step) + ")")) || { problem: "unanswered" };
    let ready = await prepare();
    while (ready.problem && ready.problem !== "left" && Date.now() < until) {
      await sleep(200);
      ready = await prepare();
    }
    let problem = ready.problem;
    if (!problem && step.action === "click") {
      const at = { x: ready.x, y: ready.y, button: "left", clickCount: 1 };
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: ready.x, y: ready.y });
      await send("Input.dispatchMouseEvent", Object.assign({ type: "mousePressed" }, at));
      await send("Input.dispatchMouseEvent", Object.assign({ type: "mouseReleased" }, at));
      await sleep(settleMs);
    }
    if (!problem && step.action === "enter") {
      const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
      await send("Input.dispatchKeyEvent", Object.assign({ type: "keyDown", text: "\r" }, key));
      await send("Input.dispatchKeyEvent", Object.assign({ type: "keyUp" }, key));
      await sleep(settleMs);
    }
    if (!problem && step.action === "type") {
      await send("Input.insertText", { text: step.text || "" });
      if (step.text && (await ask("(" + fieldIsFilled + ")()")) === false) problem = "refused";
    }
    tried.push({ problem, saw: ready.saw ? clip(ready.saw, 400) : undefined });
    if (problem) return;
  }
};
`;

/**
 * Tries the steps of one point in a browser context of its own, so nothing an
 * earlier point left behind (storage, cookies) counts for it. An outcome that is
 * not `done` ran out of time. Never throws.
 */
export const PROVE_POINT_SOURCE = String.raw`
const provePoint = async (browser, url, steps, { pointMs, page: limits = { loadMs: 5000, blankMs: 2000, settleMs: 500 }, step: waits }) => {
  const origin = new URL(url).origin;
  const outcome = { done: false, tried: [] };
  let context;
  const work = async () => {
    context = (await browser.send("Target.createBrowserContext")).browserContextId;
    const page = await openPage(browser, url, Object.assign({ browserContextId: context }, limits));
    const last = steps[steps.length - 1];
    if (steps.length > 1 && last.action === "look") {
      // Seen before anything was done, the text proves nothing afterwards.
      const { result } = await page.send("Runtime.evaluate", {
        expression: "(" + prepareStep + ")(" + JSON.stringify(origin) + "," + JSON.stringify(last) + ")", returnByValue: true,
      });
      outcome.before = Boolean(result.value && !result.value.problem);
    }
    const loaded = page.report().exceptions.length;
    await trySteps(page.send, origin, steps, outcome.tried, waits);
    outcome.thrown = page.report().exceptions.slice(loaded);
    outcome.done = true;
    return (await page.send("Page.captureScreenshot", { format: "jpeg", quality: 70 })).data;
  };
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, pointMs); });
  const data = await Promise.race([work().catch(() => undefined), late]);
  clearTimeout(timer);
  // What still goes on after its time must not change the answer.
  const answer = Object.assign({}, outcome, { tried: outcome.tried.map(({ problem }) => ({ problem })) });
  if (context) await browser.send("Target.disposeBrowserContext", { browserContextId: context }).catch(() => {});
  return { answer, data };
};
`;

/**
 * Takes a picture of one page, in a browser context of its own and always at the
 * same size, with nothing moving, so two pictures of an unchanged page look the
 * same. Gives a reason of ours instead when there is none. Never throws.
 */
export const PICTURE_PAGE_SOURCE = String.raw`
const PICTURE_WIDTH = 1280;
/** A longer page is cut off here. */
const PICTURE_MAX_HEIGHT = 4000;

/** Runs in the page: ends what moves and says what was opened. */
const holdStill = () => {
  for (const animation of document.getAnimations()) {
    try {
      animation.finish();
    } catch {
      animation.cancel(); // One that has no end.
    }
  }
  if (document.activeElement) document.activeElement.blur();
  const [visit] = performance.getEntriesByType("navigation");
  return { status: (visit && visit.responseStatus) || 0, height: Math.ceil(document.documentElement.scrollHeight) };
};

const picturePage = async (browser, url, { pageMs, page: limits = { loadMs: 5000, blankMs: 2000, settleMs: 1000 } }) => {
  let context;
  const work = async () => {
    context = (await browser.send("Target.createBrowserContext")).browserContextId;
    const page = await openPage(browser, url, Object.assign({
      browserContextId: context,
      prepare: async (send) => {
        await send("Emulation.setDeviceMetricsOverride", { width: PICTURE_WIDTH, height: 800, deviceScaleFactor: 1, mobile: false });
        await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      },
    }, limits));
    const { visible } = page.report();
    if (!visible) return { problem: visible === false ? "blank" : "left" };
    const { result } = await page.send("Runtime.evaluate", { expression: "(" + holdStill + ")()", returnByValue: true });
    const { status, height } = result.value;
    if (status >= 400) return { problem: "status" };
    const clip = { x: 0, y: 0, width: PICTURE_WIDTH, height: Math.min(Math.max(height, 800), PICTURE_MAX_HEIGHT), scale: 1 };
    const { data } = await page.send("Page.captureScreenshot", { format: "jpeg", quality: 80, captureBeyondViewport: true, clip });
    return { data };
  };
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve({ problem: "late" }), pageMs); });
  const outcome = await Promise.race([work().catch(() => ({ problem: "late" })), late]);
  clearTimeout(timer);
  if (context) await browser.send("Target.disposeBrowserContext", { browserContextId: context }).catch(() => {});
  return outcome;
};
`;

/**
 * Serves the build on a free local port, asks for `/`, then opens it when there
 * is a browser, and tries the given steps on a page that shows something, then those of each point, then takes a picture of each page. Prints one JSON line (see `probeSchema` in open-app.ts) and kills
 * everything it started, by its own deadline at the latest.
 */
export const OPEN_APP_SOURCE = String.raw`
const openApp = async ({ serve, budgetMs, profile, picture, cover, steps, points = [], pointMs, pointsMs, pages = [], pageMs, pagesMs, links }) => {
  const until = Date.now() + budgetMs;
  const { spawn } = require("node:child_process");
  const { createServer } = require("node:net");
  const result = {};
  const groups = [];
  let log = "";
  let opened;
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
    if (result.tried) result.thrown = opened.report().exceptions.slice(result.page.exceptions.length);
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
    if (binary) {
      const browser = launchBrowser(start, binary, profile);
      opened = await openPage(browser, url);
      result.page = opened.report();
      // Asked before the steps, which change the page.
      const linked = links && result.page.visible ? await opened.ask(linkedPaths) : [];
      if (Array.isArray(linked)) result.links = linked.slice(0, MAX_LINKED_PAGES).map((path) => ({ path }));
      const takePicture = async (path) => {
        const { data } = await opened.send("Page.captureScreenshot", { format: "jpeg", quality: 70 });
        require("node:fs").writeFileSync(path, Buffer.from(data, "base64"));
        return true;
      };
      // Before the steps, which change the page. They go on without it.
      if (cover && result.page.visible) result.covered = await takePicture(cover).catch(() => false);
      if (steps.length && result.page.visible) {
        result.tried = [];
        await trySteps(opened.send, new URL(url).origin, steps, result.tried);
        result.pictured = await takePicture(picture);
      }
      if (points.length && result.page.visible) {
        result.points = [];
        const until = Date.now() + pointsMs;
        for (const [index, pointSteps] of points.entries()) {
          const left = Math.min(pointMs, until - Date.now());
          // Nothing given to try, or too little time to open the page: said as such by the caller.
          if (!pointSteps.length || left < 2000) {
            result.points.push({ done: false, tried: [] });
            continue;
          }
          const { answer, data } = await provePoint(browser, url, pointSteps, { pointMs: left });
          if (data) {
            require("node:fs").writeFileSync(picture + "." + index, Buffer.from(data, "base64"));
            answer.pictured = true;
          }
          result.points.push(answer);
        }
      }
      if (pages.length) {
        result.pages = [];
        const until = Date.now() + pagesMs;
        for (const [index, path] of pages.entries()) {
          const left = Math.min(pageMs, until - Date.now());
          const { data, problem } = left < 2000 ? { problem: "late" } : await picturePage(browser, new URL(path, url).href, { pageMs: left });
          if (data) require("node:fs").writeFileSync(picture + ".page" + index, Buffer.from(data, "base64"));
          result.pages.push(data ? {} : { problem });
        }
      }
      if (links) await openLinkedPages(browser, url, result.links || [], until - 1000);
    }
  } catch { /* What is missing from the result was not seen. */ }
  finish();
};
`;
