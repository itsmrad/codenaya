import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { judgeOpenedApp, openApp, parseProbe } from "./open-app";
import { BROWSER_SOURCE } from "./open-app-script";
import type { Sandbox } from "./provider/types";

const page = (extra: object = {}) => ({ exceptions: [], failedAssets: [], visible: true, ...extra });
const thrown = (text: string, url = "http://127.0.0.1:4111/assets/index.js") => ({ exceptions: [{ text, url }] });

describe("judgeOpenedApp", () => {
  it("claims a browser only when the page was seen in one", () => {
    expect(judgeOpenedApp({ status: 200, page: page() }, false)).toEqual({ opened: "browser", failed: false });
    expect(judgeOpenedApp({ status: 200 }, false)).toEqual({ opened: "answer", failed: false });
    expect(judgeOpenedApp({ status: 200, page: page({ visible: null }) }, false)).toEqual({ opened: "answer", failed: false });
  });

  it.each([
    ["a server error", { status: 500, log: "TypeError: Cannot read properties of undefined (reading 'url')" }],
    ["an uncaught exception", { status: 200, page: page(thrown("TypeError: items.map is not a function")) }],
    ["an undefined name", { status: 200, page: page(thrown("ReferenceError: token is not defined")) }],
    ["a syntax error", { status: 200, page: page(thrown("SyntaxError: Invalid or unexpected token")) }],
    ["a misused hook", { status: 200, page: page(thrown("Error: Minified React error #321; visit https://react.dev/errors/321 for the full message")) }],
    ["a blank page", { status: 200, page: page({ visible: false }) }],
  ])("fails on %s, but not in a project with environment variables", (_case, probe) => {
    expect(judgeOpenedApp(probe, false)).toMatchObject({ opened: null, failed: true });
    expect(judgeOpenedApp(probe, true)).toMatchObject({ opened: null, failed: false, reason: expect.any(String) });
  });

  it.each([
    "Error: supabaseUrl is required.",
    "Error: STRIPE_SECRET_KEY is not set",
    "Error: Missing publishableKey",
    "FirebaseError: Firebase: Error (auth/invalid-api-key).",
    "TypeError: Failed to construct 'URL': Invalid URL",
    "TypeError: Failed to fetch",
    "Error: getaddrinfo ENOTFOUND db.example.com",
    "Error: Error creating WebGL context.",
  ])("does not blame the code for: %s", (text) => {
    expect(judgeOpenedApp({ status: 500, log: text }, false)).toMatchObject({ opened: null, failed: false, details: text });
    expect(judgeOpenedApp({ status: 200, page: page(thrown(text)) }, false).failed).toBe(false);
    expect(judgeOpenedApp({ status: 200, page: page({ ...thrown(text), visible: false }) }, false).failed).toBe(false);
  });

  it("notes problems that leave the page working", () => {
    for (const problems of [
      thrown("Error: Minified React error #418; visit https://react.dev/errors/418"),
      thrown("TypeError: t is null", "https://analytics.example.com/tag.js"),
      { failedAssets: ["/extra.js (HTTP 404)"] },
    ]) {
      expect(judgeOpenedApp({ status: 200, page: page(problems) }, false)).toMatchObject({ opened: "browser", failed: false, details: expect.any(String) });
    }
  });

  it("notes an app that did not start or has no first page", () => {
    expect(judgeOpenedApp({ log: "Error: Cannot find module" }, false)).toMatchObject({ opened: null, failed: false });
    expect(judgeOpenedApp({ status: 404 }, false)).toMatchObject({ opened: null, failed: false });
  });
});

describe("parseProbe", () => {
  it("reads the last line and refuses anything else", () => {
    expect(parseProbe('noise\n{"status":200}\n')).toEqual({ status: 200 });
    for (const bad of ["", "null", "[1]x", '{"status":"200"}', '{"status":200,"page":{}}', JSON.stringify({ log: "x".repeat(100_001) })]) {
      expect(parseProbe(bad)).toBeNull();
    }
  });
});

type Message = { id: number; method: string; params: Record<string, unknown>; sessionId?: string };
type Client = { send: (method: string, params?: object, sessionId?: string) => Promise<unknown>; listen: (listener: (event: object) => void) => void };
const { connectDevtools, openPage } = new Function("require", `${BROWSER_SOURCE}; return { connectDevtools, openPage };`)(() => ({})) as {
  connectDevtools: (input: PassThrough, output: PassThrough, timeoutMs?: number) => Client;
  openPage: (client: Client, url: string, limits: object) => Promise<{ send: Client["send"]; report: () => object }>;
};

/** The browser's end of the pipe: answers each call, and sends `events` once the page is told to load. */
const fakeBrowser = (events: Array<[method: string, params: object]>, visible: unknown = true) => {
  const input = new PassThrough();
  const output = new PassThrough();
  const calls: Message[] = [];
  const emit = (message: object) => output.write(`${JSON.stringify(message)}\0`);
  input.on("data", (chunk: Buffer) => {
    for (const text of chunk.toString().split("\0").filter(Boolean)) {
      const message = JSON.parse(text) as Message;
      calls.push(message);
      const results: Record<string, object> = {
        "Target.createTarget": { targetId: "t" },
        "Target.attachToTarget": { sessionId: "s" },
        "Runtime.evaluate": { result: { value: visible } },
      };
      const result = results[message.method] ?? {};
      if (message.method === "Broken.call") emit({ id: message.id, error: { message: "no such call" } });
      else if (message.method !== "Silent.call") emit({ id: message.id, result });
      if (message.method === "Page.navigate") {
        for (const [method, params] of events) emit({ method, params, sessionId: "s" });
        emit({ method: "Page.loadEventFired", params: {}, sessionId: "s" });
      }
    }
  });
  return { client: connectDevtools(input, output, 50), calls, output };
};
const ORIGIN = "http://127.0.0.1:4111";
const limits = { loadMs: 50, blankMs: 0, settleMs: 5 };
const report = async (...args: Parameters<typeof fakeBrowser>) => (await openPage(fakeBrowser(...args).client, `${ORIGIN}/`, limits)).report();

describe("the browser script", () => {
  it("reports what the page threw and the scripts and styles that did not load", async () => {
    const request = (requestId: string, type: string, url: string) => ["Network.requestWillBeSent", { requestId, type, request: { url } }] as [string, object];
    expect(await report([
      ["Runtime.exceptionThrown", { exceptionDetails: { exceptionId: 1, text: "Uncaught", url: `${ORIGIN}/a.js`, exception: { description: "TypeError: x\n    at f" } } }],
      ["Runtime.exceptionThrown", { exceptionDetails: { exceptionId: 2, text: "Uncaught (in promise)", exception: { value: "nope" } } }],
      ["Runtime.exceptionThrown", { exceptionDetails: { exceptionId: 3, text: "Uncaught (in promise)" } }],
      ["Runtime.exceptionRevoked", { exceptionId: 3 }],
      request("1", "Script", `${ORIGIN}/gone.js`),
      ["Network.responseReceived", { requestId: "1", response: { status: 404 } }],
      request("2", "Stylesheet", `${ORIGIN}/down.css`),
      ["Network.loadingFailed", { requestId: "2", errorText: "net::ERR_FAILED" }],
      request("3", "Script", "https://other.example/tag.js"),
      ["Network.responseReceived", { requestId: "3", response: { status: 404 } }],
      request("4", "Image", `${ORIGIN}/no.png`),
      ["Network.responseReceived", { requestId: "4", response: { status: 404 } }],
    ])).toEqual({
      visible: true,
      exceptions: [
        { text: "TypeError: x\n    at f", url: `${ORIGIN}/a.js` },
        { text: 'Uncaught (in promise) "nope"', url: "" },
      ],
      failedAssets: [`${ORIGIN}/gone.js (HTTP 404)`, `${ORIGIN}/down.css (net::ERR_FAILED)`],
    });
  });

  it("caps what a page can report", async () => {
    const throws = Array.from({ length: 20 }, () =>
      ["Runtime.exceptionThrown", { exceptionDetails: { text: "Uncaught", exception: { description: "x".repeat(9_000) } } }] as [string, object]);
    const { exceptions } = (await report(throws)) as { exceptions: Array<{ text: string }> };
    expect(exceptions).toHaveLength(5);
    expect(exceptions[0].text).toHaveLength(1_500);
  });

  it("tells a blank page from one it could not judge", async () => {
    expect(await report([], false)).toMatchObject({ visible: false });
    expect(await report([], null)).toMatchObject({ visible: null });
  });

  it("answers dialogs, and keeps the page open for further calls", async () => {
    const { client, calls } = fakeBrowser([["Page.javascriptDialogOpening", { message: "Hi" }]]);
    const opened = await openPage(client, `${ORIGIN}/`, limits);
    await opened.send("Page.captureScreenshot");
    expect(calls).toContainEqual(expect.objectContaining({ method: "Page.handleJavaScriptDialog", params: { accept: true }, sessionId: "s" }));
    expect(calls.at(-1)).toMatchObject({ method: "Page.captureScreenshot", sessionId: "s" });
  });

  it("rejects a call that fails, gets no answer or loses the browser", async () => {
    const { client, output } = fakeBrowser([]);
    await expect(client.send("Broken.call")).rejects.toThrow("Broken.call: no such call");
    await expect(client.send("Silent.call")).rejects.toThrow("timed out");
    const pending = client.send("Silent.call");
    output.destroy();
    await expect(pending).rejects.toThrow("The browser closed");
  });
});

/** Runs the real script in this machine's Node, with stand-ins for npx and the browser. */
describe("openApp", () => {
  let dir: string;
  const executable = (name: string, source: string) => {
    writeFileSync(join(dir, name), `#!${process.execPath}\n${source}`);
    chmodSync(join(dir, name), 0o755);
  };
  /** `npx vite preview`: a server that answers with `status`. */
  const serves = (status: number) => executable("npx", `
    require("node:fs").writeFileSync("server.pid", String(process.pid));
    console.error("server says hello");
    require("node:http").createServer((request, response) => { response.statusCode = ${status}; response.end("hi"); })
      .listen(Number(process.argv[process.argv.indexOf("--port") + 1]), "127.0.0.1");`);
  /** A browser whose page shows `visible` and throws `error`. */
  const browser = (visible: boolean, error?: string) => executable("chromium", `
    const fs = require("node:fs");
    fs.writeFileSync("browser.pid", String(process.pid));
    const say = (message) => fs.writeSync(4, JSON.stringify(message) + "\\0");
    require("node:fs").createReadStream(null, { fd: 3 }).on("data", (chunk) => {
      for (const { id, method } of chunk.toString().split("\\0").filter(Boolean).map((text) => JSON.parse(text))) {
        say({ id, result: { targetId: "t", sessionId: "s", result: { value: ${visible} } } });
        if (method !== "Page.navigate") continue;
        const text = ${JSON.stringify(error ?? "")};
        if (text) say({ method: "Runtime.exceptionThrown", sessionId: "s", params: { exceptionDetails: { exceptionId: 1, text, exception: { description: text } } } });
        say({ method: "Page.loadEventFired", params: {}, sessionId: "s" });
      }
    });`);
  const run = vi.fn();
  const open = (timeLeftMs = 60_000) =>
    openApp({ id: "sbx", run } as unknown as Sandbox, dir, { framework: "vite", hasEnvVars: false, timeLeftMs });
  const isAlive = (name: string) => {
    try {
      process.kill(Number(readFileSync(join(dir, name), "utf8")), 0);
      return true;
    } catch {
      return false;
    }
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "open-app-"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    run.mockReset().mockImplementation(async (command: string, { cwd, timeoutMs }: { cwd: string; timeoutMs: number }) => {
      const { status, stdout, stderr } = spawnSync("sh", ["-c", command], {
        cwd, timeout: timeoutMs, encoding: "utf8",
        // Only the stand-ins and the system's own tools, so a browser on this machine is never started.
        env: { PATH: `${dir}:${join(process.execPath, "..")}:/usr/bin:/bin` } as unknown as NodeJS.ProcessEnv,
      });
      return { exitCode: status ?? 1, stdout, stderr };
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it("opens the page in the browser, and stops the server and the browser", { timeout: 30_000 }, async () => {
    serves(200);
    browser(true);
    expect(await open()).toEqual({ opened: "browser", failed: false, details: undefined });
    // Killed, but the system may take a moment to clear them away.
    await vi.waitFor(() => expect([isAlive("server.pid"), isAlive("browser.pid")]).toEqual([false, false]));
  });

  it("fails on what the page throws", { timeout: 30_000 }, async () => {
    serves(200);
    browser(true, "TypeError: items.map is not a function");
    expect(await open()).toEqual({
      opened: null, failed: true, reason: "The first page throws an error while it loads.", details: "TypeError: items.map is not a function",
    });
  });

  it("fails on a server error with the server's own output", { timeout: 30_000 }, async () => {
    serves(500);
    expect(await open()).toEqual({ opened: null, failed: true, reason: "The first page answered with HTTP 500.", details: "server says hello" });
    await vi.waitFor(() => expect(isAlive("server.pid")).toBe(false));
  });

  it("only notes a server that ends, with what it printed", { timeout: 30_000 }, async () => {
    executable("npx", 'console.error("cannot serve this"); process.exitCode = 1;');
    expect(await open()).toMatchObject({ opened: null, failed: false, details: "cannot serve this" });
  });

  it("never fails when the script can't run, and says that something may be left running", async () => {
    run.mockRejectedValue(new Error("timed out"));
    expect(await open()).toMatchObject({ opened: null, failed: false, cutShort: true });
    run.mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" });
    expect(await open()).toMatchObject({ opened: null, failed: false, cutShort: true });
  });

  it("stays within the time that is left, and does not start without enough of it", async () => {
    run.mockResolvedValue({ exitCode: 0, stdout: '{"status":200}', stderr: "" });
    await open(20_000);
    expect(run).toHaveBeenCalledWith(expect.stringContaining('"budgetMs":15000'), { cwd: dir, timeoutMs: 20_000, requestTimeoutMs: 20_000 });
    run.mockClear();
    expect(await open(10_000)).toMatchObject({ opened: null, failed: false });
    expect(run).not.toHaveBeenCalled();
  });
});
