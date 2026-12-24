import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PREVIEW_BRIDGE_SCRIPT, installPreviewBridge, readPreviewMessage, routePreviewMessage } from "./preview-bridge";
import {
  MAX_ENTRIES,
  NO_ACTIVITY,
  addActivity,
  installPreviewInspector,
  type ActivityBatch,
} from "./preview-inspector";

// Run from their source, the way the injected <script> runs them.
const install = new Function(
  `return (win) => (${String(installPreviewBridge)})(win, "codenaya-preview", 1, 2048, ${String(installPreviewInspector)});`,
)() as (win: unknown) => void;

const IDE = "https://ide.example";
const APP = "https://4000-abc.e2b.app";

class FakeXhr {
  status = 0;
  listeners: [string, () => void][] = [];
  open(...args: unknown[]) { return ["opened", this, ...args]; }
  send(...args: unknown[]) { return ["sent", this, ...args]; }
  addEventListener(type: string, listener: () => void) { this.listeners.push([type, listener]); }
  emit(type: string) { this.listeners.filter(([one]) => one === type).forEach(([, listener]) => listener()); }
}

const setup = (ancestorOrigins = [IDE]) => {
  const listeners: [string, (event: unknown) => void][] = [];
  const emit = (type: string, event: unknown) => listeners.filter(([one]) => one === type).forEach(([, listener]) => listener(event));
  const log = vi.fn((...args: unknown[]): unknown => (args.length ? "native" : undefined));
  const native = { log, info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const fetched = vi.fn(function (this: unknown, ...args: unknown[]): Promise<unknown> {
    void args;
    return Promise.resolve({ status: 200 });
  });
  const parent = { postMessage: vi.fn() };
  class Xhr extends FakeXhr {}
  const win = {
    parent,
    location: { ancestorOrigins, href: APP + "/", hostname: "4000-abc.e2b.app" },
    document: { referrer: "", cookie: "", baseURI: APP + "/" },
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.push([type, listener]),
    console: { ...native },
    fetch: fetched,
    XMLHttpRequest: Xhr,
    setTimeout,
  };
  install(win);
  const command = (kind: string, origin = IDE) =>
    emit("message", { source: parent, origin, data: { source: "codenaya-preview", version: 1, kind } });
  const posts = () => parent.postMessage.mock.calls.filter(([message]) => message.kind === "inspect");
  /** Everything reported so far, read back the way the IDE does. */
  const received = () =>
    posts().map(([data]) => {
      const read = readPreviewMessage({ data, origin: APP, source: parent as unknown as Window }, parent as unknown as Window, APP);
      if (read?.kind !== "inspect") throw new Error("The IDE refused " + JSON.stringify(data));
      return read;
    });
  const texts = () => received().flatMap((batch) => batch.messages.entries.map((entry) => entry.text));
  const requests = () => received().flatMap((batch) => batch.requests.entries);
  return { win, native, fetched, parent, emit, command, posts, received, texts, requests };
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("when it reports", () => {
  it("sends nothing until the IDE asks, then what happened before, to the IDE's origin only", () => {
    const { win, command, posts, texts } = setup();
    win.console.log("early");
    vi.advanceTimersByTime(1000);
    command("inspect:on", "https://foreign.example");
    expect(posts()).toHaveLength(0);
    command("inspect:on");
    expect(texts()).toEqual(["early"]);
    expect(posts().every(([, target]) => target === IDE)).toBe(true);
  });

  it("answers at once even with nothing to tell, and doesn't repeat itself", () => {
    const { win, command, posts, texts } = setup();
    command("inspect:on");
    expect(posts()).toHaveLength(1);
    win.console.log("one");
    vi.advanceTimersByTime(200);
    command("inspect:on");
    expect(texts()).toEqual(["one"]);
  });

  it("notes nothing on a page whose parent it can't verify", () => {
    const { win, native, fetched } = setup([]);
    expect(win.console.log).toBe(native.log);
    expect(win.fetch).toBe(fetched);
  });

  it("keeps the last 100 of each kind while off, and says how many it dropped", async () => {
    const { win, command, received } = setup();
    await win.fetch("/first");
    for (let index = 0; index < 250; index++) win.console.log("n" + index);
    command("inspect:on");
    const [{ messages, requests }] = received();
    expect(messages.entries).toHaveLength(100);
    expect(messages.entries.at(-1)?.text).toBe("n249");
    expect(messages.skipped).toBe(150);
    // A chatty console doesn't push the requests out.
    expect(requests.entries).toHaveLength(1);
  });

  it("puts a burst into one post per 200 ms, and stops when told", () => {
    const { win, command, received, posts } = setup();
    command("inspect:on");
    for (let index = 0; index < 500; index++) win.console.log("n" + index);
    expect(posts()).toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(posts()).toHaveLength(2);
    expect(received()[1].messages).toMatchObject({ skipped: 400 });
    win.console.log("last");
    command("inspect:off");
    vi.advanceTimersByTime(1000);
    expect(posts()).toHaveLength(2);
  });
});

describe("the console", () => {
  const written = (...args: unknown[]) => {
    const { win, command, texts } = setup();
    win.console.log(...args);
    command("inspect:on");
    return texts()[0];
  };

  it("passes every call on unchanged, with its own result", () => {
    const { win, native } = setup();
    const value = { a: 1 };
    expect(win.console.log("x", value)).toBe("native");
    expect(native.log).toHaveBeenCalledExactlyOnceWith("x", value);
    expect(native.log.mock.contexts[0]).toBe(win.console);
    win.console.error("bad", value);
    expect(native.error).toHaveBeenCalledExactlyOnceWith("bad", value);
  });

  it("reports the level, and uncaught errors as the browser lists them", () => {
    const { win, command, emit, received } = setup();
    win.console.warn("careful");
    win.console.error("bad");
    emit("error", { error: new TypeError("x is undefined"), message: "Uncaught" });
    emit("error", { error: null, message: "ResizeObserver loop limit exceeded" });
    emit("unhandledrejection", { reason: "no" });
    command("inspect:on");
    expect(received()[0].messages.entries.map(({ level, text }) => [level, text.split("\n")[0]])).toEqual([
      ["warn", "careful"],
      ["error", "bad"],
      ["error", "Uncaught TypeError: x is undefined"],
      ["error", "Uncaught (in promise) no"],
    ]);
  });

  it("writes values as a console would", () => {
    class User { name = "Ada"; }
    expect(written("hi", 1, true, null, undefined, BigInt(10), Symbol("s"))).toBe("hi 1 true null undefined 10 Symbol(s)");
    expect(written({ a: "x", b: [1, { c: 2 }] }, new User())).toBe('{a: "x", b: [1, {c: 2}]} User {name: "Ada"}');
    expect(written(new Map([[1, 2]]), new Date(NaN), () => 1)).toBe("Map(1) Invalid Date [function]");
    expect(written("%cVite%c %s took %d ms", "color:red", "", "build", 12, "extra")).toBe("Vite build took 12 ms extra");
    expect(written("100%s")).toBe("100%s");
  });

  it("includes an error's stack, with its message where the browser leaves it out", () => {
    const error = new Error("Boom");
    expect(written(error)).toBe(error.stack);
    error.stack = "render@App.tsx:3";
    expect(written(error)).toBe("Error: Boom\nrender@App.tsx:3");
  });

  it("survives cycles, getters and hostile objects without running the app's code", () => {
    const getter = vi.fn();
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    Object.defineProperty(loop, "secret", { enumerable: true, get: getter });
    expect(written(loop)).toBe("{self: [circular], secret: (getter)}");
    expect(getter).not.toHaveBeenCalled();
    const trap = new Proxy({}, { getPrototypeOf: () => { throw new Error("trap"); } });
    expect(written("before", trap)).toBe("before [unreadable]");
  });

  it("doesn't loop when reading a value logs again", () => {
    const { win, command, texts, native } = setup();
    const noisy = new Proxy({}, { ownKeys: () => { win.console.log(); return []; } });
    win.console.log(noisy);
    command("inspect:on");
    expect(texts()).toHaveLength(1);
    expect(native.log).toHaveBeenCalledTimes(2);
  });

  it("caps arguments, keys, depth and length", () => {
    const wide = Object.fromEntries(Array.from({ length: 5000 }, (_, index) => ["k" + index, index]));
    expect(written(wide)).toMatch(/k19: 19, \.\.\.}$/);
    expect(written(Array(1e6).fill(0))).toHaveLength("[]".length + 20 * 3 + 3);
    expect(written({ a: { b: { c: { d: 1 } } } })).toBe("{a: {b: {c: {...}}}}");
    expect(written("x".repeat(1e6))).toHaveLength(4096);
    expect(written(...Array(50).fill(1))).toBe("1 ".repeat(20) + "...");
  });
});

describe("fetch", () => {
  it("hands on the same call and the same response, untouched", async () => {
    const { win, fetched, command, requests } = setup();
    const response = { status: 201, get body() { throw new Error("read the body"); }, get headers() { throw new Error("read the headers"); } };
    fetched.mockResolvedValueOnce(response);
    const init = { method: "post", body: "secret body", headers: { authorization: "Bearer x" } };
    expect(await win.fetch("/api/todos?page=2", init)).toBe(response);
    expect(fetched).toHaveBeenCalledExactlyOnceWith("/api/todos?page=2", init);
    expect(fetched.mock.contexts[0]).toBe(win);
    // Called bare, as an app mostly does: the page's own global is as good as none.
    const bare = win.fetch;
    await bare("/bare");
    expect([undefined, globalThis]).toContain(fetched.mock.contexts[1]);
    command("inspect:on");
    expect(requests()[0]).toEqual({ method: "POST", url: APP + "/api/todos?page=2", status: 201, outcome: "done", ms: 0 });
  });

  it("fails with the app's own error, and tells a cancelled request from a failed one", async () => {
    const { win, fetched, command, requests } = setup();
    const lost = new TypeError("Failed to fetch");
    fetched.mockRejectedValueOnce(lost);
    await expect(win.fetch(new URL("https://api.example/x"))).rejects.toBe(lost);
    fetched.mockRejectedValueOnce(new DOMException("Aborted", "AbortError"));
    await expect(win.fetch({ url: APP + "/y", method: "PUT" })).rejects.toThrow("Aborted");
    fetched.mockImplementationOnce(() => { throw lost; });
    expect(() => win.fetch("/z")).toThrow(lost);
    command("inspect:on");
    expect(requests().map(({ method, url, status, outcome }) => [method, url, status, outcome])).toEqual([
      ["GET", "https://api.example/x", 0, "failed"],
      ["PUT", APP + "/y", 0, "cancelled"],
    ]);
  });

  it("leaves a failure the app doesn't handle unhandled", async () => {
    const { win, fetched } = setup();
    const lost = new TypeError("Failed to fetch");
    fetched.mockRejectedValueOnce(lost);
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    vi.useRealTimers();
    try {
      void win.fetch("/x");
      await vi.waitFor(() => expect(unhandled).toHaveBeenCalledExactlyOnceWith(lost, expect.anything()));
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it.each([
    ["https://ada:pw@api.example/a#access_token=1", "https://api.example/a"],
    ["/a?api_key=abc&page=2&X-Amz-Signature=ff&code=1", APP + "/a?api_key=***&page=2&X-Amz-Signature=***&code=***"],
    ["/a?q=abc123def456ghi789jkl0&city=Berlin", APP + "/a?q=***&city=Berlin"],
    ["/a?next=" + encodeURIComponent("https://b.example/?token=1"), APP + "/a?next=***"],
    ["/a?since=2026-12-24T10:00:00.000Z&author=ada", APP + "/a?since=2026-12-24T10:00:00.000Z&author=ada"],
    ["data:text/plain,private", "data:..."],
  ])("keeps secrets out of %s", async (url, expected) => {
    const { win, command, requests } = setup();
    await win.fetch(url);
    command("inspect:on");
    expect(decodeURI(requests()[0].url)).toBe(decodeURI(expected));
  });
});

describe("XMLHttpRequest", () => {
  it("passes calls on unchanged and reports each request once", () => {
    const { win, command, requests } = setup();
    const xhr = new win.XMLHttpRequest();
    expect(xhr.open("put", "/api/save", true)).toEqual(["opened", xhr, "put", "/api/save", true]);
    expect(xhr.send("private body")).toEqual(["sent", xhr, "private body"]);
    vi.advanceTimersByTime(30);
    xhr.status = 500;
    xhr.emit("loadend");
    xhr.emit("loadend");

    const cancelled = new win.XMLHttpRequest();
    cancelled.open("GET", "/slow");
    cancelled.send();
    cancelled.emit("abort");
    cancelled.emit("loadend");

    const lost = new win.XMLHttpRequest();
    lost.open("GET", "/lost");
    lost.send();
    lost.emit("loadend");

    command("inspect:on");
    expect(requests()).toEqual([
      { method: "PUT", url: APP + "/api/save", status: 500, outcome: "done", ms: 30 },
      { method: "GET", url: APP + "/slow", status: 0, outcome: "cancelled", ms: 0 },
      { method: "GET", url: APP + "/lost", status: 0, outcome: "failed", ms: 0 },
    ]);
  });
});

describe("what the IDE takes", () => {
  const frame = {} as Window;
  const batch: ActivityBatch = {
    messages: { entries: [{ level: "log", text: "hi" }], skipped: 0 },
    requests: { entries: [], skipped: 0 },
  };
  const read = (fields: object, event: object = {}) =>
    readPreviewMessage({ data: { source: "codenaya-preview", version: 1, kind: "inspect", ...batch, ...fields }, origin: APP, source: frame, ...event }, frame, APP);

  it("refuses other origins, windows and malformed entries", () => {
    expect(read({})).toEqual({ kind: "inspect", ...batch });
    expect(read({}, { origin: "https://evil.example" })).toBeNull();
    expect(read({}, { source: {} })).toBeNull();
    for (const entry of [{ level: "log" }, { level: "fatal", text: "x" }, { level: "log", text: "x".repeat(4097) }]) {
      expect(read({ messages: { entries: [entry], skipped: 0 } })).toBeNull();
    }
    expect(read({ messages: { entries: Array(101).fill(batch.messages.entries[0]), skipped: 0 } })).toBeNull();
    expect(read({ requests: { entries: [{ method: "GET", url: "/", status: "200", outcome: "done", ms: 1 }], skipped: 0 } })).toBeNull();
  });

  it("never reaches the error banner", () => {
    const onError = vi.fn();
    routePreviewMessage(read({}), onError, vi.fn(), vi.fn(), vi.fn());
    expect(onError).not.toHaveBeenCalled();
  });

  it("keeps the newest 500 with stable ids, and counts the rest", () => {
    const full: ActivityBatch = { ...batch, messages: { entries: Array(100).fill(batch.messages.entries[0]), skipped: 5 } };
    let activity = NO_ACTIVITY;
    for (let post = 0; post < 6; post++) activity = addActivity(activity, full);
    expect(activity.messages.entries).toHaveLength(MAX_ENTRIES);
    expect(activity.messages.entries[0].id).toBe(101);
    expect(activity.messages.skipped).toBe(130);
    expect(activity.requests).toBe(NO_ACTIVITY.requests);
  });

  it("is part of the injected script, which has no way to end early or depend on the page's charset", () => {
    expect(PREVIEW_BRIDGE_SCRIPT).toContain(String(installPreviewInspector));
    expect(PREVIEW_BRIDGE_SCRIPT.match(/<\/script/g)).toHaveLength(1);
    expect(String(installPreviewInspector)).toMatch(/^[\x00-\x7F]*$/);
  });
});
