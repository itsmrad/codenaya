import { describe, expect, it, vi } from "vitest";

import type { AppError } from "./app-error";
import {
  PREVIEW_BRIDGE_SCRIPT,
  PREVIEW_MESSAGE_SOURCE,
  installPreviewBridge,
  injectPreviewBridge,
  insertBridge,
  previewTargetOrigin,
  readPreviewMessage,
  routePreviewMessage,
} from "./preview-bridge";

describe("injectPreviewBridge", () => {
  it("puts the script first in <head>", () => {
    expect(injectPreviewBridge('<html><head lang="en"><title>x</title></head></html>')).toBe(
      `<html><head lang="en">${PREVIEW_BRIDGE_SCRIPT}<title>x</title></head></html>`,
    );
  });

  it("falls back to <html>, then to the start of the document", () => {
    expect(injectPreviewBridge("<html><body></body></html>")).toBe(
      `<html>${PREVIEW_BRIDGE_SCRIPT}<body></body></html>`,
    );
    expect(injectPreviewBridge("<h1>Hi</h1>")).toBe(`${PREVIEW_BRIDGE_SCRIPT}<h1>Hi</h1>`);
  });

  it("injects only once", () => {
    const once = injectPreviewBridge("<head></head>");
    expect(injectPreviewBridge(once)).toBe(once);
  });

  it("works from its source alone", () => {
    const fromSource = new Function(`return (${String(insertBridge)});`)() as typeof insertBridge;
    for (const html of [
      '<html><head lang="en"><title>x</title></head></html>',
      "<html><body></body></html>",
      "<h1>Hi</h1>",
      injectPreviewBridge("<head></head>"),
    ]) {
      expect(fromSource(html, PREVIEW_BRIDGE_SCRIPT)).toBe(injectPreviewBridge(html));
    }
  });
});

describe("previewTargetOrigin", () => {
  it("returns the origin of an http(s) URL, port included", () => {
    expect(previewTargetOrigin("https://4000-abc.e2b.app/x?y=1")).toBe("https://4000-abc.e2b.app");
    expect(previewTargetOrigin("http://localhost:5173/")).toBe("http://localhost:5173");
  });

  it("is null for URLs with no usable origin", () => {
    for (const url of ["about:blank", "blob:https://a.example/id", "data:text/html,hi", "not a url", "", null, undefined]) {
      expect(previewTargetOrigin(url)).toBeNull();
    }
  });
});

describe("readPreviewMessage", () => {
  const frame = {} as Window;
  const previewUrl = "https://4000-abc.e2b.app";
  const data = {
    source: PREVIEW_MESSAGE_SOURCE,
    version: 1,
    kind: "runtime",
    message: "x is not defined",
    stack: "ReferenceError: x is not defined\n    at App",
  };
  const event = { data, origin: "https://4000-abc.e2b.app", source: frame };

  it("accepts a runtime error from the preview iframe", () => {
    expect(readPreviewMessage(event, frame, previewUrl)).toEqual({
      kind: "runtime",
      message: data.message,
      stack: data.stack,
    });
  });

  it("ignores other windows and origins", () => {
    expect(readPreviewMessage({ ...event, source: {} as Window }, frame, previewUrl)).toBeNull();
    expect(readPreviewMessage({ ...event, source: null }, frame, previewUrl)).toBeNull();
    expect(readPreviewMessage({ ...event, origin: "https://evil.example" }, frame, previewUrl)).toBeNull();
    expect(readPreviewMessage(event, null, previewUrl)).toBeNull();
    expect(readPreviewMessage(event, frame, null)).toBeNull();
    expect(readPreviewMessage({ ...event, origin: "null" }, frame, "about:blank")).toBeNull();
  });

  it("ignores malformed or foreign payloads", () => {
    for (const bad of [
      "x is not defined",
      { ...data, source: "other" },
      { ...data, version: 2 },
      { ...data, message: 42 },
      null,
    ]) {
      expect(readPreviewMessage({ ...event, data: bad }, frame, previewUrl)).toBeNull();
    }
  });

  it("accepts a build error from Vite's overlay", () => {
    const build = {
      source: PREVIEW_MESSAGE_SOURCE,
      version: 1,
      kind: "build",
      message: "[plugin:vite:react-babel] Unexpected token (3:4)",
      file: "/home/user/app/src/App.tsx:3:4",
    };
    expect(readPreviewMessage({ ...event, data: build }, frame, previewUrl)).toEqual({
      kind: "build",
      message: build.message,
      file: "src/App.tsx",
      line: 3,
    });
    expect(
      readPreviewMessage({ ...event, data: { ...build, kind: "other" } }, frame, previewUrl),
    ).toBeNull();
  });

  it("reads a new page from the preview iframe only (#486)", () => {
    const page = { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "page", message: "" };
    expect(readPreviewMessage({ ...event, data: page }, frame, previewUrl)).toEqual({ kind: "page" });
    // Another window or origin can't clear the preview's errors.
    expect(readPreviewMessage({ ...event, data: page, source: {} as Window }, frame, previewUrl)).toBeNull();
    expect(readPreviewMessage({ ...event, data: page, origin: "https://evil.example" }, frame, previewUrl)).toBeNull();
    expect(readPreviewMessage({ ...event, data: { ...page, source: "other" } }, frame, previewUrl)).toBeNull();
  });

  const element = {
    tag: "button", id: "save", classes: ["primary"], text: "Save",
    outerHTML: "<button>Save</button>", domPath: "body > button", siblingText: "Form",
    rect: { x: 1, y: 2, width: 30, height: 40 },
  };
  const picked = { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "select:picked", element };

  it("accepts picks only from the preview source and origin", () => {
    const pickEvent = { ...event, data: picked };
    expect(readPreviewMessage(pickEvent, frame, previewUrl)).toEqual({ kind: "select:picked", element });
    expect(readPreviewMessage({ ...pickEvent, source: {} as Window }, frame, previewUrl)).toBeNull();
    expect(readPreviewMessage({ ...pickEvent, origin: "https://other.example" }, frame, previewUrl)).toBeNull();
  });

  it("refuses every oversized pick field and non-finite rects", () => {
    const invalid = [
      { tag: "x".repeat(65) }, { id: "x".repeat(129) },
      { text: "x".repeat(201) }, { outerHTML: "x".repeat(2049) },
      { domPath: "x".repeat(513) }, { siblingText: "x".repeat(301) },
      { classes: Array(21).fill("x") }, { classes: ["x".repeat(65)] },
      ...["x", "y", "width", "height"].flatMap((field) =>
        [Infinity, -Infinity, NaN].map((value) => ({ rect: { ...element.rect, [field]: value } }))),
    ];
    for (const fields of invalid) {
      expect(readPreviewMessage({ ...event, data: { ...picked, element: { ...element, ...fields } } }, frame, previewUrl)).toBeNull();
    }
  });

  it("routes select:picked without setting or clearing a runtime error", () => {
    const setRuntimeError = vi.fn();
    const onPick = vi.fn();
    const onOff = vi.fn();
    const onCleared = vi.fn();
    routePreviewMessage(readPreviewMessage({ ...event, data: picked }, frame, previewUrl), setRuntimeError, onPick, onOff, onCleared);
    expect(onPick).toHaveBeenCalledWith(element);
    expect(setRuntimeError).not.toHaveBeenCalled();
    routePreviewMessage({ kind: "page" }, setRuntimeError, onPick, onOff, onCleared);
    expect(setRuntimeError).toHaveBeenCalledExactlyOnceWith(null);
    const cleared = { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "data:cleared", failed: false };
    routePreviewMessage(readPreviewMessage({ ...event, data: cleared }, frame, previewUrl), setRuntimeError, onPick, onOff, onCleared);
    expect(onCleared).toHaveBeenCalledExactlyOnceWith(false);
    expect(setRuntimeError).toHaveBeenCalledOnce();
  });

  it("truncates long text", () => {
    const long = "a".repeat(10_000);
    const error = readPreviewMessage({ ...event, data: { ...data, message: long, stack: long } }, frame, previewUrl) as AppError;
    expect(error?.message).toHaveLength(2048);
    expect(error?.stack).toHaveLength(2048);
  });
});

describe("installPreviewBridge", () => {
  // Run from its source, the way the injected <script> runs it.
  const install = new Function(`return (${String(installPreviewBridge)});`)() as typeof installPreviewBridge;

  class ElementStub {
    tagName = "BUTTON";
    id = "save";
    classList = ["primary"];
    textContent = "Save";
    outerHTML = "<button>Save</button>";
    parentElement = null;
    getBoundingClientRect() { return { x: 1, y: 2, width: 30, height: 40 }; }
  }
  const setup = (ancestorOrigins = ["https://ide.example"], referrer = "https://fallback.example/projects/1") => {
    const listeners: Record<string, (event: unknown) => void> = {};
    const posted: Array<{ message: string; stack?: string }> = [];
    const original = vi.fn();
    const postMessage = vi.fn((message: { message: string; stack?: string }) => posted.push(message));
    const win = {
      parent: { postMessage },
      location: { ancestorOrigins, hostname: "preview.example" },
      document: { referrer, activeElement: new ElementStub(), cookie: "" },
      Element: ElementStub,
      addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener),
      console: { error: original },
      setTimeout,
    };
    install(win as unknown as typeof window, PREVIEW_MESSAGE_SOURCE, 1, 2048);
    // The new-page signal; its own test covers it.
    posted.splice(0, 1);
    return { win, listeners, posted, original, postMessage };
  };
  it("names the project files an element was made in, nearest first, and never those of packages", () => {
    const origin = "https://preview.example";
    const pick = (fiber: object) => {
      const { win, listeners, posted } = setup();
      Object.assign(win.location, { origin });
      const target = Object.assign(new ElementStub(), { "__reactFiber$x1": fiber });
      listeners.message({ source: win.parent, origin: "https://ide.example", data: { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "select:on" } });
      listeners.click({ target, preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() });
      return (posted[0] as unknown as { element: { sources?: unknown } }).element.sources;
    };
    const deps = `${origin}/node_modules/.vite/deps/react-dom_client.js?v=1:1:1`;
    const app = { _debugStack: { stack: `App@${origin}/src/App.tsx:3:4\nreact_stack_bottom_frame@${deps}\nx@${origin}/src/main.tsx:1:1` } };
    const button = { _debugStack: { stack: `Error: react-stack-top-frame\n    at Form (${origin}/src/my%20forms/Form.tsx?t=17:20:5)` }, _debugOwner: app };
    expect(pick({ _debugStack: { stack: `Error\n    at jsxDEV (${deps})\n    at Slot (https://cdn.example/src/evil.js:1:1)` }, _debugOwner: button }))
      .toEqual({ own: false, files: ["/src/my forms/Form.tsx", "/src/App.tsx"] });
    expect(pick(button)).toEqual({ own: true, files: ["/src/my forms/Form.tsx", "/src/App.tsx"] });
    expect(pick({ _debugSource: { fileName: "/home/user/app/src/App.tsx" } })).toEqual({ own: true, files: ["/home/user/app/src/App.tsx"] });
    expect(pick({})).toBeUndefined();
  });
  it("finds the element a circled area or a click is about, for the parent only", () => {
    type Box = { name: string; at: [left: number, top: number, right: number, bottom: number]; parentElement: Box | null; children: Box[] };
    const box = (name: string, at: Box["at"], children: Box[] = []): Box => {
      const [left, top, right, bottom] = at;
      const element: Box = Object.assign(new ElementStub(), {
        name, at, id: name, children, parentElement: null,
        getBoundingClientRect: () => ({ left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top }),
        contains: (other: Box | null) => {
          while (other && other !== element) other = other.parentElement;
          return other === element;
        },
      });
      for (const child of children) child.parentElement = element;
      return element;
    };
    const page = box("page", [0, 0, 400, 400], [
      box("card", [20, 20, 180, 180], [box("title", [30, 30, 170, 60]), box("text", [30, 80, 170, 160])]),
      box("other", [220, 20, 380, 180]),
    ]);
    const elementFromPoint = (x: number, y: number) => {
      const hit = (element: Box): Box | null => {
        const [left, top, right, bottom] = element.at;
        if (x < left || y < top || x > right || y > bottom) return null;
        return element.children.map(hit).find(Boolean) ?? element;
      };
      return hit(page);
    };
    const { win, listeners } = setup();
    Object.assign(win.document, { elementFromPoint });
    const pick = (x: number, y: number, width: number, height: number, origin = "https://ide.example") => {
      const answer = vi.fn();
      const data = { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "area:pick", area: { x, y, width, height } };
      listeners.message({ source: win.parent, origin, data, ports: [{ postMessage: answer }] });
      return answer.mock.calls.map(([element]) => element && element.id);
    };
    // Around one part, around a part with all it holds, and around two parts.
    expect(pick(25, 25, 150, 45)).toEqual(["title"]);
    expect(pick(10, 10, 180, 180)).toEqual(["card"]);
    expect(pick(10, 10, 380, 180)).toEqual(["page"]);
    // Nothing whole inside: what is at the middle, as for a click.
    expect(pick(40, 90, 20, 20)).toEqual(["text"]);
    expect(pick(300, 100, 0, 0)).toEqual(["other"]);
    expect(pick(900, 900, 0, 0)).toEqual([null]);
    expect(pick(300, 100, 0, 0, "https://evil.example")).toEqual([]);
  });

  it("selects only on parent commands, suppresses navigation, and leaves on Esc", () => {
    const { win, listeners, posted } = setup();
    const remove = vi.fn();
    const style = {};
    Object.assign(win, {
      Element: ElementStub,
      document: { createElement: () => ({ style, remove }), documentElement: { appendChild: vi.fn() } },
    });
    const command = { source: win.parent, origin: "https://ide.example", data: { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "select:on" } };
    const click = { target: new ElementStub(), preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() };
    listeners.message({ ...command, source: {} });
    listeners.click(click);
    expect(click.preventDefault).not.toHaveBeenCalled();
    listeners.message(command);
    listeners.mousemove(click);
    expect(style).toMatchObject({ width: "30px", height: "40px" });
    listeners.click(click);
    expect(click.preventDefault).toHaveBeenCalledOnce();
    expect(click.stopPropagation).toHaveBeenCalledOnce();
    expect(posted).toEqual([expect.objectContaining({ kind: "select:picked", element: expect.objectContaining({ text: "Save" }) })]);
    expect(remove).toHaveBeenCalledOnce();
    listeners.click(click);
    expect(posted).toHaveLength(1);
    listeners.message(command);
    listeners.keydown({ ...click, key: "Escape" });
    expect(posted).toHaveLength(2);
    expect(posted[1]).toMatchObject({ kind: "select:off" });
    listeners.click(click);
    expect(posted).toHaveLength(2);
  });

  it.each([
    { ancestors: ["https://ide.example"], referrer: "https://other.example/projects/1", expected: "https://ide.example" },
    { ancestors: [], referrer: "https://fallback.example/projects/1", expected: "https://fallback.example" },
  ])("pins Select to the embedding origin: $expected", ({ ancestors, referrer, expected }) => {
    const { win, listeners, posted, postMessage } = setup(ancestors, referrer);
    const command = { source: win.parent, origin: expected, data: { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "select:on" } };
    const click = { target: new ElementStub(), preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() };
    listeners.message({ ...command, origin: "https://foreign.example" });
    listeners.click(click);
    expect(posted).toHaveLength(0);
    listeners.message(command);
    // A navigated parent cannot cancel a valid selection either.
    listeners.message({ ...command, origin: "https://foreign.example", data: { ...command.data, kind: "select:off" } });
    listeners.click(click);
    expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "select:picked" }), expected);
  });

  it("disables Select without a usable embedding origin", () => {
    for (const referrer of ["", "invalid", "about:blank"]) {
      const { win, listeners, posted } = setup([], referrer);
      listeners.message({ source: win.parent, origin: "https://foreign.example", data: { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "select:on" } });
      listeners.keydown({ key: "Enter" });
      expect(posted).toHaveLength(0);
    }
  });

  it.each(["Enter", " "])("picks the focused element with %j and suppresses activation", (key) => {
    const { win, listeners, posted, postMessage } = setup();
    listeners.message({ source: win.parent, origin: "https://ide.example", data: { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "select:on" } });
    const event = { key, target: null, preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() };
    listeners.keydown({ ...event, key: "Tab" });
    expect(posted).toHaveLength(0);
    expect(event.preventDefault).not.toHaveBeenCalled();
    listeners.keydown(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopImmediatePropagation).toHaveBeenCalledOnce();
    expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "select:picked", element: expect.objectContaining({ text: "Save" }) }), "https://ide.example");
    listeners.keydown(event);
    expect(posted).toHaveLength(1);
  });

  it.each(["null", "body", "html"])("ignores Enter and Space with %s focused, without suppressing them", (focused) => {
    const { win, listeners, posted } = setup();
    const body = new ElementStub();
    const html = new ElementStub();
    Object.assign(win.document, {
      body,
      documentElement: html,
      activeElement: ({ null: null, body, html } as Record<string, ElementStub | null>)[focused],
    });
    listeners.message({ source: win.parent, origin: "https://ide.example", data: { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "select:on" } });
    for (const key of ["Enter", " "]) {
      const event = { key, target: null, preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn() };
      listeners.keydown(event);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(event.stopImmediatePropagation).not.toHaveBeenCalled();
    }
    expect(posted).toHaveLength(0);
  });

  it("posts Escape to the pinned embedding origin only", () => {
    const { win, listeners, postMessage } = setup();
    listeners.message({ source: win.parent, origin: "https://ide.example", data: { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "select:on" } });
    listeners.keydown({ key: "Escape", preventDefault: vi.fn(), stopPropagation: vi.fn() });
    expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "select:off" }), "https://ide.example");
  });

  it("clears the app's saved data only when the parent asks, then answers", async () => {
    const { win, listeners, postMessage } = setup();
    // A cross-site frame: a write without SameSite=None is refused without a
    // word, and Partitioned writes reach their own jar.
    const jar = { plain: new Set(["theme"]), partitioned: new Set(["sid"]) };
    Object.defineProperty(win.document, "cookie", {
      configurable: true,
      get: () => [...jar.plain, ...jar.partitioned].map((name) => name + "=1").join("; "),
      set: (value: string) => {
        if (!value.includes("Max-Age=0") || !value.includes("SameSite=None")) return;
        jar[value.includes("Partitioned") ? "partitioned" : "plain"].delete(value.split("=")[0]);
      },
    });
    const remove = vi.fn(() => Promise.resolve(true));
    const unregister = vi.fn(() => Promise.resolve(true));
    const deleteDatabase = vi.fn(() => {
      const request = {} as { onblocked?: () => void };
      // The app still holds it open.
      setTimeout(() => request.onblocked?.(), 0);
      return request;
    });
    const localStorage = { clear: vi.fn() };
    Object.assign(win, {
      localStorage,
      sessionStorage: { clear: vi.fn() },
      caches: { keys: () => Promise.resolve(["v1"]), delete: remove },
      navigator: { serviceWorker: { getRegistrations: () => Promise.resolve([{ unregister }]) } },
      indexedDB: { databases: () => Promise.resolve([{ name: "todos" }]), deleteDatabase },
    });
    const command = { source: win.parent, origin: "https://ide.example", data: { source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "data:clear" } };

    listeners.message({ ...command, origin: "https://foreign.example" });
    expect(localStorage.clear).not.toHaveBeenCalled();

    listeners.message(command);
    await vi.waitFor(() =>
      expect(postMessage).toHaveBeenLastCalledWith({ source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "data:cleared", failed: false }, "https://ide.example"),
    );
    expect(localStorage.clear).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith("v1");
    expect(unregister).toHaveBeenCalledOnce();
    expect(deleteDatabase).toHaveBeenCalledWith("todos");
    expect(win.document.cookie).toBe("");

    // The in-browser preview's host owns the worker and caches on this origin.
    win.location.hostname = "abc.webcontainer-api.io";
    localStorage.clear.mockClear();
    listeners.message(command);
    await vi.waitFor(() =>
      expect(postMessage).toHaveBeenLastCalledWith({ source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "data:cleared", failed: false }, "https://ide.example"),
    );
    expect(localStorage.clear).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
    expect(unregister).toHaveBeenCalledOnce();
    win.location.hostname = "preview.example";

    // A store the page may not touch is reported, and the rest still clears.
    localStorage.clear.mockImplementation(() => { throw new Error("SecurityError"); });
    listeners.message(command);
    await vi.waitFor(() =>
      expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "data:cleared", failed: true }), "https://ide.example"),
    );
    expect(remove).toHaveBeenCalledTimes(2);

    // A cookie the writes don't reach (a deeper path, say) is reported too.
    localStorage.clear.mockImplementation(() => {});
    Object.defineProperty(win.document, "cookie", { get: () => "admin=1", set: () => {} });
    postMessage.mockClear();
    listeners.message(command);
    await vi.waitFor(() =>
      expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "data:cleared", failed: true }), "https://ide.example"),
    );
  });

  // React 19's dev log for an error an error boundary caught (#335).
  const boundaryLog = (error: unknown) => [
    "%o\n\n%s\n\n%s\n",
    error,
    "The above error occurred in the <App> component.",
    "React will try to recreate this component tree from scratch using the error boundary you provided, ErrorBoundary.",
  ];

  it("reports a boundary-caught error once and still logs it", () => {
    const { win, posted, original } = setup();
    const error = new Error("Render exploded");

    win.console.error(...boundaryLog(error));
    expect(original).toHaveBeenCalledWith(...boundaryLog(error));
    expect(posted).toEqual([
      expect.objectContaining({ source: PREVIEW_MESSAGE_SOURCE, kind: "runtime", message: "Render exploded" }),
    ]);

    // Within the same task a repeat isn't posted again.
    win.console.error(...boundaryLog(error));
    expect(posted).toHaveLength(1);
    expect(original).toHaveBeenCalledTimes(2);
  });

  it("reports the same error again after the tick, as after an edit that didn't fix it", async () => {
    const { win, listeners, posted } = setup();
    const error = new Error("Still broken");

    win.console.error(...boundaryLog(error));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // React Refresh retries the boundary and logs the identical error.
    win.console.error(...boundaryLog(error));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // A stackless rejection repeated by a re-clicked handler.
    listeners.unhandledrejection({ reason: "no stack" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    listeners.unhandledrejection({ reason: "no stack" });

    expect(posted.map((message) => message.message)).toEqual([
      "Still broken",
      "Still broken",
      "no stack",
      "no stack",
    ]);
  });

  it("ignores the browser's ResizeObserver loop notices, but not Script error.", () => {
    const { listeners, posted } = setup();

    listeners.error({ error: null, message: "ResizeObserver loop completed with undelivered notifications." });
    listeners.error({ error: null, message: "ResizeObserver loop limit exceeded" });
    listeners.error({ error: null, message: "Script error." });
    expect(posted.map((message) => message.message)).toEqual(["Script error."]);
  });

  it("reports a thrown non-Error from the boundary log", () => {
    const { win, posted } = setup();

    win.console.error(...boundaryLog("boom"));
    expect(posted).toEqual([expect.objectContaining({ message: "boom" })]);
  });

  it("dedupes window error and a log of the same error", () => {
    const { win, listeners, posted } = setup();
    const error = new Error("Boom");

    listeners.error({ error, message: "Uncaught Error: Boom" });
    win.console.error(...boundaryLog(error));
    expect(posted).toHaveLength(1);
  });

  it("leaves an app's own handled console.error alone", () => {
    const { win, posted, original } = setup();

    win.console.error(new Error("fetch failed"));
    win.console.error("Could not load", new Error("fetch failed"));
    expect(posted).toHaveLength(0);
    expect(original).toHaveBeenCalledTimes(2);
  });

  it.each([
    "Hydration failed because the server rendered HTML didn't match the client.",
    "A tree hydrated but some attributes of the server rendered HTML didn't match the client properties.",
    "Text content does not match server-rendered HTML.",
  ])("reports hydration console errors without a boundary log: %s", (message) => {
    for (const value of [message, new Error(message)]) {
      const { win, posted, original } = setup();
      win.console.error(value);
      expect(posted).toEqual([expect.objectContaining({ kind: "runtime", message })]);
      expect(original).toHaveBeenCalledWith(value);
    }
  });

  it("never throws on a hostile error object, and still logs", () => {
    const { win, listeners, posted, original } = setup();
    const hostile = Object.create(Error.prototype, {
      message: { get: () => { throw new Error("getter"); } },
    });
    const prototypeTrap = new Proxy({}, {
      getPrototypeOf: () => { throw new Error("trap"); },
    });

    expect(() => win.console.error(...boundaryLog(hostile))).not.toThrow();
    expect(() => win.console.error(...boundaryLog(prototypeTrap))).not.toThrow();
    expect(() => listeners.unhandledrejection({ reason: hostile })).not.toThrow();
    expect(original).toHaveBeenCalledTimes(2);
    expect(posted).toHaveLength(0);
  });

  it("reports uncaught errors and rejections", () => {
    const { listeners, posted } = setup();

    listeners.error({ error: new Error("Uncaught one"), message: "x" });
    listeners.unhandledrejection({ reason: "plain reason" });
    expect(posted.map((message) => message.message)).toEqual(["Uncaught one", "plain reason"]);
  });

  it("announces each new document before the app's scripts run (#486)", () => {
    const posted: unknown[] = [];
    const win = {
      parent: { postMessage: (message: unknown) => posted.push(message) },
      addEventListener: vi.fn(),
      console: { error: vi.fn() },
      setTimeout,
    };
    install(win as unknown as typeof window, PREVIEW_MESSAGE_SOURCE, 1, 2048);
    expect(posted).toEqual([{ source: PREVIEW_MESSAGE_SOURCE, version: 1, kind: "page", message: "" }]);
  });

  it("does nothing outside an iframe", () => {
    const original = vi.fn();
    const win = { addEventListener: vi.fn(), console: { error: original } } as unknown as typeof window;
    (win as { parent: unknown }).parent = win;
    install(win, PREVIEW_MESSAGE_SOURCE, 1, 2048);
    expect(win.addEventListener).not.toHaveBeenCalled();
    expect(win.console.error).toBe(original);
  });

  describe("dev error overlays", () => {
    /** A Vite overlay element as `ErrorOverlay` builds it, open shadow root and all. */
    const overlay = (parts: Record<string, string>) => ({
      nodeName: "VITE-ERROR-OVERLAY",
      shadowRoot: {
        querySelector: (selector: string) =>
          selector in parts ? { textContent: parts[selector] } : null,
      },
    });
    const compileError = overlay({
      ".plugin": "[plugin:vite:import-analysis]",
      ".message-body": '  Failed to resolve import "./Missing" from "src/App.tsx".  ',
      ".file": "/home/user/app/src/App.tsx:2:19",
    });

    const setupDom = (readyState: string, existing: { nodeName: string } | null = null) => {
      const posted: Array<Record<string, unknown>> = [];
      const documentListeners: Record<string, () => void> = {};
      const observers: Array<{ callback: (records: unknown[]) => void; target: unknown }> = [];
      const body = {
        querySelector: (selector: string) => existing?.nodeName.toLowerCase() === selector ? existing : null,
        querySelectorAll: (selector: string) => existing?.nodeName.toLowerCase() === selector ? [existing] : [],
      };
      const win = {
        parent: { postMessage: (message: Record<string, unknown>) => posted.push(message) },
        addEventListener: vi.fn(),
        console: { error: vi.fn() },
        setTimeout,
        document: {
          readyState,
          body,
          addEventListener: (type: string, listener: () => void) => (documentListeners[type] = listener),
        },
        MutationObserver: class {
          constructor(readonly callback: (records: unknown[]) => void) {}
          observe(target: unknown) {
            observers.push({ callback: this.callback, target });
          }
        },
      };
      install(win as unknown as typeof window, PREVIEW_MESSAGE_SOURCE, 1, 2048);
      posted.splice(0, 1);
      const append = (...nodes: unknown[]) =>
        observers.forEach(({ callback }) => callback([{ addedNodes: nodes }]));
      return { posted, documentListeners, observers, body, append };
    };

    const nextOverlay = (parts: Record<string, string>) => ({
      nodeName: "NEXTJS-PORTAL",
      shadowRoot: {
        querySelector: (selector: string) => selector in parts ? { textContent: parts[selector] } : null,
      },
    });

    it("reads Next's title, description, and first codeframe location", () => {
      const portal = nextOverlay({
        "#nextjs__container_errors_label": "Runtime Error",
        "#nextjs__container_errors_desc": "Cannot read properties of undefined",
        "[data-nextjs-codeframe] .code-frame-header [data-text]": "app/page.tsx (7:3) @ Page",
      });
      const { posted, observers } = setupDom("complete", portal);
      expect(posted).toEqual([expect.objectContaining({
        kind: "build",
        message: "Runtime Error\nCannot read properties of undefined",
        file: "app/page.tsx:7:3",
      })]);
      expect(observers.filter(({ target }) => target === portal.shadowRoot)).toHaveLength(1);
    });

    it("observes a Next portal populated after attachment, and later error updates", () => {
      const parts: Record<string, string> = {};
      const portal = nextOverlay(parts);
      const { posted, observers, append } = setupDom("complete");
      append(portal);
      expect(posted).toHaveLength(0);
      parts["#nextjs__container_errors_label"] = "Build Error";
      parts["#nextjs__container_errors_desc"] = "Failed to compile";
      parts["[data-nextjs-codeframe] p"] = "./app/page.tsx (3:8) @ Page";
      parts["[data-nextjs-codeframe] pre"] = "Unexpected token";
      const observer = observers.find(({ target }) => target === portal.shadowRoot)!;
      observer.callback([]);
      expect(posted).toEqual([expect.objectContaining({ kind: "build", file: "./app/page.tsx:3:8", message: "Build Error\nFailed to compile\nUnexpected token" })]);
      parts["#nextjs__container_errors_desc"] = "Module not found";
      observer.callback([]);
      expect(posted).toHaveLength(2);
      expect(observers.filter(({ target }) => target === portal.shadowRoot)).toHaveLength(1);
    });

    it("ignores a Next indicator or missing shadow root, and bounds long messages", () => {
      const { posted, append } = setupDom("complete");
      expect(() => append({ nodeName: "NEXTJS-PORTAL" }, nextOverlay({}))).not.toThrow();
      expect(posted).toHaveLength(0);
      append(nextOverlay({ "#nextjs__container_errors_desc": "x".repeat(3000) }));
      expect(posted[0].message).toHaveLength(2048);
    });

    it("reads the older Next 15 terminal's first source file link", () => {
      const { posted } = setupDom("complete", nextOverlay({
        "#nextjs__container_errors_label": "Build Error",
        "#nextjs__container_errors_desc": "Failed to compile",
        "[data-nextjs-terminal] [data-with-open-in-editor-link-source-file]": "./app/page.tsx:4:9",
        "[data-nextjs-terminal] pre": "Module not found: Can't resolve './Missing'",
      }));
      expect(posted).toEqual([expect.objectContaining({
        file: "./app/page.tsx:4:9",
        message: "Build Error\nFailed to compile\nModule not found: Can't resolve './Missing'",
      })]);
    });

    it("reports an overlay appended to <body> as a build error", () => {
      const { posted, observers, body, append } = setupDom("complete");

      expect(observers).toEqual([expect.objectContaining({ target: body })]);
      append({ nodeName: "DIV" }, compileError);

      expect(posted).toEqual([
        {
          source: PREVIEW_MESSAGE_SOURCE,
          version: 1,
          kind: "build",
          message: '[plugin:vite:import-analysis] Failed to resolve import "./Missing" from "src/App.tsx".',
          file: "/home/user/app/src/App.tsx:2:19",
        },
      ]);
    });

    it("waits for <body> while the page loads, then reads an overlay already there", () => {
      const { posted, observers, documentListeners } = setupDom("loading", compileError);

      expect(observers).toHaveLength(0);
      documentListeners.DOMContentLoaded();
      expect(observers).toHaveLength(1);
      expect(posted).toEqual([expect.objectContaining({ kind: "build" })]);
    });

    it("ignores an overlay without a message, and never throws on a broken one", () => {
      const { posted, append } = setupDom("complete");
      const broken = {
        nodeName: "VITE-ERROR-OVERLAY",
        shadowRoot: { querySelector: () => { throw new Error("detached"); } },
      };

      expect(() => append(overlay({ ".file": "src/App.tsx" }), broken, null)).not.toThrow();
      expect(posted).toHaveLength(0);
    });
  });

  it("is what the injected script runs", () => {
    expect(PREVIEW_BRIDGE_SCRIPT).toContain(String(installPreviewBridge));
  });
});
