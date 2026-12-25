// @vitest-environment happy-dom
import { getFunctionName } from "convex/server";
import { MotionGlobalConfig } from "motion/react";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sandbox: {} as Record<string, unknown>,
  files: [{ _id: "f", name: "package.json", type: "file", content: "{}" }],
  sandboxEnabled: [] as boolean[],
  results: {} as Record<string, unknown>,
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock("convex/react", async (original) => ({ ...(await original<object>()), useQuery: (query: Parameters<typeof getFunctionName>[0]) => mocks.results[getFunctionName(query)], useQueries: () => ({}), useMutation: () => async () => undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/projects/p", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/features/sandbox-preview/hooks/use-sandbox", () => ({
  useSandbox: ({ enabled }: { enabled: boolean }) => {
    mocks.sandboxEnabled.push(enabled);
    return mocks.sandbox;
  },
}));
vi.mock("../hooks/use-files", () => ({ useFilesWithContent: () => mocks.files }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("motion/react", async (original) => ({ ...(await original<object>()), useReducedMotion: () => true }));
// Lays out by measuring, which this DOM can't.
vi.mock("allotment", () => {
  const Box = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return { Allotment: Object.assign(Box, { Pane: Box }) };
});

import type { Id } from "../../../../convex/_generated/dataModel";
import { usePreviewErrors } from "@/features/sandbox-preview/hooks/use-preview-errors";
import { PreviewView } from "./preview-view";
// Loaded up front, so its lazy import resolves at once.
import "./project-setup-dialog";

const checkRunning = vi.fn(async () => {});
const running = (previewUrl: string) => ({
  status: "running", previewUrl, sandboxId: "sbx_1", error: null, errorKind: null, appError: null, phase: null, terminalOutput: "",
  restart: () => {}, recoverDevServer: async () => "unavailable", checkRunning,
});
let root: ReturnType<typeof createRoot>;
const render = (previewUrl: string, firstBuild = false, sandbox: Record<string, unknown> = {}) => {
  mocks.sandbox = { ...running(previewUrl), ...sandbox };
  return act(async () => root.render(createElement(PreviewView, {
    projectId: "p" as Id<"projects">, firstBuild, visible: true, onOpenEnvVars: () => {}, onElementPicked: () => {}, onOpenFile: () => {}, onShowChat: () => {},
  })));
};
const loadFrame = () => act(async () => { document.querySelector("iframe")!.dispatchEvent(new Event("load")); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  MotionGlobalConfig.skipAnimations = true;
  // The DOM logs that it loads no frame.
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers();
  checkRunning.mockClear();
  mocks.sandboxEnabled = [];
  mocks.results = {};
  mocks.toast.error.mockClear();
  mocks.toast.success.mockClear();
  mocks.toast.warning.mockClear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  MotionGlobalConfig.skipAnimations = false;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("asks whether the preview still runs when its frame loads again, not on its first load", async () => {
  await render("about:blank#one");
  await loadFrame();
  expect(checkRunning).not.toHaveBeenCalled();
  await loadFrame();
  expect(checkRunning).toHaveBeenCalledOnce();

  // A restarted preview's first load is a first load again.
  await render("about:blank#two");
  await loadFrame();
  expect(checkRunning).toHaveBeenCalledOnce();
});

it("says why a project with too much text has no preview, and offers nothing that can't help", async () => {
  const before = mocks.files;
  mocks.files = "This project has more than 14 MB of text." as never;
  mocks.sandbox = { ...running(""), status: "idle", previewUrl: null };
  await act(async () => root.render(createElement(PreviewView, {
    projectId: "p" as Id<"projects">, firstBuild: false, visible: true, onOpenEnvVars: () => {}, onElementPicked: () => {}, onOpenFile: () => {}, onShowChat: () => {},
  })));
  mocks.files = before;
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("This project has more than 14 MB of text.");
  expect([...document.querySelectorAll("button")].map((one) => one.textContent)).not.toContain("Use in-browser preview");
});

it("offers the install and start commands from the menu and on the failed start", async () => {
  mocks.results = { "projects:getById": {} };
  const dialog = () => document.querySelector('[role="dialog"]')?.textContent;
  await render("about:blank");
  await act(async () => {
    document.querySelector('[aria-label="Refresh options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((one) => one.textContent === "Install and start commands")!;
  await act(async () => item.click());
  expect(dialog()).toContain("Save and restart");

  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const show = (errorKind: string) => {
    mocks.sandbox = { ...running(""), status: "error", previewUrl: null, error: "Could not detect dev server port.", errorKind };
    return act(async () => root.render(createElement(PreviewView, {
      key: errorKind, projectId: "p" as Id<"projects">, firstBuild: false, visible: true, onOpenEnvVars: () => {}, onElementPicked: () => {}, onOpenFile: () => {}, onShowChat: () => {},
    })));
  };
  const button = () => [...document.querySelectorAll("button")].find((one) => one.textContent === "Install and start commands");
  // Not a problem the commands can solve.
  await show("rate_limit");
  expect(button()).toBeUndefined();
  await show("transient");
  await act(async () => button()!.click());
  expect(dialog()).toContain("Save and restart");
});

it("reloads only once the app says it cleared its saved data", async () => {
  await render("https://app.example");
  const app = { postMessage: vi.fn() };
  const frame = () => document.querySelector("iframe")!;
  const first = frame();
  Object.defineProperty(first, "contentWindow", { value: app });
  const cleared = () => act(async () => {
    const event = new MessageEvent("message", {
      data: { source: "codenaya-preview", version: 1, kind: "data:cleared", failed: false },
      origin: "https://app.example",
    });
    Object.defineProperty(event, "source", { value: app });
    window.dispatchEvent(event);
  });

  // Unasked: the app can't make the IDE reload it.
  await cleared();
  expect(frame()).toBe(first);

  await act(async () => {
    document.querySelector('[aria-label="Refresh options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((one) => one.textContent);
  expect(items.indexOf("Restart sandbox")).toBeLessThan(items.indexOf("Clear saved data and reload"));
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((one) => one.textContent === "Clear saved data and reload")!;
  await act(async () => item.click());
  expect(app.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "data:clear" }), "https://app.example");
  expect(frame()).toBe(first);

  await cleared();
  expect(frame()).not.toBe(first);
  expect(mocks.toast.success).toHaveBeenCalledWith("Cleared saved data. HttpOnly cookies and the browser cache stay.");
});

it("asks to refresh, then restart, when the app never answers a clear", async () => {
  await render("https://app.example");
  const app = { postMessage: vi.fn() };
  Object.defineProperty(document.querySelector("iframe")!, "contentWindow", { value: app });
  await act(async () => {
    document.querySelector('[aria-label="Refresh options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((one) => one.textContent === "Clear saved data and reload")!;
  await act(async () => item.click());
  await act(async () => vi.advanceTimersByTime(5000));
  expect(mocks.toast.error).toHaveBeenCalledWith(
    "Couldn't clear this app's saved data. Refresh the page and try again. If it still fails, restart the preview.",
  );
});

it("drops a clear wait when the frame reloads", async () => {
  await render("https://app.example");
  const app = { postMessage: vi.fn() };
  Object.defineProperty(document.querySelector("iframe")!, "contentWindow", { value: app });
  await act(async () => {
    document.querySelector('[aria-label="Refresh options"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((one) => one.textContent === "Clear saved data and reload")!;
  await act(async () => item.click());
  await act(async () => document.querySelector('[aria-label="Refresh page"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await act(async () => vi.advanceTimersByTime(5000));
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it("listens to the app's console only while its tab is open, and starts over on a new page", async () => {
  await render("https://app.example");
  // Past the reload that follows a start.
  await act(async () => vi.advanceTimersByTime(2500));
  const app = { postMessage: vi.fn() };
  Object.defineProperty(document.querySelector("iframe")!, "contentWindow", { value: app });
  const says = (fields: object, origin = "https://app.example") => act(async () => {
    const event = new MessageEvent("message", { data: { source: "codenaya-preview", version: 1, ...fields }, origin });
    Object.defineProperty(event, "source", { value: app });
    window.dispatchEvent(event);
  });
  const logs = (text: string) => ({
    kind: "inspect", messages: { entries: [{ level: "log", text }], skipped: 0 }, requests: { entries: [], skipped: 0 },
  });
  const sent = () => app.postMessage.mock.calls.map(([message, target]) => [message.kind, target]);
  const press = (name: string) => act(async () => {
    const found = [...document.querySelectorAll("button")].find((one) => one.textContent === name || one.getAttribute("aria-label") === name)!;
    found.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    found.click();
  });

  await press("Toggle terminal");
  await loadFrame();
  expect(sent().some(([kind]) => kind.startsWith("inspect"))).toBe(false);
  await press("Console");
  expect(sent().at(-1)).toEqual(["inspect:on", "https://app.example"]);

  // A sandbox started before the app could report never answers.
  await act(async () => vi.advanceTimersByTime(3000));
  expect(document.body.textContent).toContain("This preview can't report its messages. Restart the preview.");

  await says(logs("from elsewhere"), "https://evil.example");
  expect(document.body.textContent).not.toContain("from elsewhere");
  await says(logs("hello from the app"));
  expect(document.body.textContent).toContain("hello from the app");

  app.postMessage.mockClear();
  await says({ kind: "page", message: "" });
  expect(document.body.textContent).not.toContain("hello from the app");
  expect(sent()).toEqual([["inspect:on", "https://app.example"]]);

  await says(logs("kept while hidden"));
  await press("Hide logs");
  expect(sent().at(-1)).toEqual(["inspect:off", "https://app.example"]);
  await press("Toggle terminal");
  await press("Console");
  expect(document.body.textContent).toContain("kept while hidden");
  // The choice outlives the page.
  await press("Hide logs");
});

describe("holding the preview during a first build", () => {
  const packageJson = mocks.files;
  const page = [{ _id: "i", name: "index.html", type: "file", content: "<p>Hi" }];
  const idle = { "conversations:getRunState": { isRunning: false }, "conversations:getActiveRun": null };
  const building = {
    "conversations:getRunState": { isRunning: true, firstBuild: true },
    "conversations:getActiveRun": { messageId: "m", firstBuild: true, steps: [] },
  };
  afterEach(() => { mocks.files = packageJson; });

  // Without a package.json, every run reads as a first build.
  it("keeps a static site's preview through later runs", async () => {
    mocks.files = page;
    mocks.results = idle;
    await render("about:blank");
    expect(mocks.sandboxEnabled.at(-1)).toBe(true);
    mocks.sandboxEnabled = [];
    mocks.results = building;
    await render("about:blank", true);
    expect(mocks.sandboxEnabled).not.toContain(false);
  });

  it("says that it builds, not that it is idle, while it waits", async () => {
    const waiting = { status: "idle", previewUrl: null };
    const strip = () => document.querySelector("[data-status]")!.textContent;
    mocks.results = building;
    await render("", true, waiting);
    expect(strip()).toContain("Building");
    mocks.results = idle;
    await render("", false, waiting);
    expect(strip()).toContain("Idle");
  });

  it("keeps a preview that only a saved start command can run through later runs", async () => {
    const project = { "projects:getById": { settings: { devCommand: "python3 app.py", setBy: "user" } } };
    mocks.files = [{ _id: "a", name: "app.py", type: "file", content: "" }];
    mocks.results = { ...idle, ...project };
    await render("about:blank");
    mocks.sandboxEnabled = [];
    mocks.results = { ...building, ...project };
    await render("about:blank", true);
    expect(mocks.sandboxEnabled).not.toContain(false);
  });

  it("still waits for the first build of a project that was opened empty", async () => {
    mocks.files = [];
    mocks.results = idle;
    await render("about:blank");
    mocks.results = building;
    mocks.files = page;
    await render("about:blank", true);
    expect(mocks.sandboxEnabled.at(-1)).toBe(false);
    mocks.results = idle;
    await render("about:blank");
    expect(mocks.sandboxEnabled.at(-1)).toBe(true);
  });
});

it("loads the page again before a cloud preview when it is still isolated for the in-browser engine", async () => {
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
  await render("about:blank");
  expect(reload).not.toHaveBeenCalled();

  await act(async () => root.unmount());
  vi.stubGlobal("crossOriginIsolated", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await render("about:blank");
  expect(reload).toHaveBeenCalledOnce();
  expect(mocks.sandboxEnabled.at(-1)).toBe(false);
});

describe("errors of a run", () => {
  const URL = "https://app.example";
  const before = mocks.files;
  const edited = [{ ...before[0], content: '{"name":"half-written"}' }];
  const read = [{ id: "r", kind: "tool", tool: "readFiles", targets: [], status: "done", startedAt: 1, endedAt: 2 }];
  const running = { "conversations:getRunState": { isRunning: true }, "conversations:getActiveRun": { messageId: "m", steps: read } };
  const idle = { "conversations:getRunState": { isRunning: false }, "conversations:getActiveRun": null };
  const frame = () => document.querySelector("iframe")!;
  const banner = () => document.querySelector('[role="alert"]')?.textContent;
  let published: ReturnType<typeof usePreviewErrors>;
  let chat: ReturnType<typeof createRoot>;
  const Chat = () => {
    published = usePreviewErrors();
    return null;
  };

  const show = (results: Record<string, unknown>, files = mocks.files, sandbox: Record<string, unknown> = {}) => {
    mocks.results = results;
    mocks.files = files;
    return render(URL, false, { syncedFiles: files, ...sandbox });
  };
  const wait = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
  /** The page on screen throws. */
  const fails = (message: string) => act(async () => {
    const event = new MessageEvent("message", { data: { source: "codenaya-preview", version: 1, kind: "runtime", message }, origin: URL });
    // This DOM loads no page, so its frames have no window.
    if (!frame().contentWindow) Object.defineProperty(frame(), "contentWindow", { value: { postMessage: vi.fn() } });
    Object.defineProperty(event, "source", { value: frame().contentWindow });
    window.dispatchEvent(event);
  });

  beforeEach(async () => {
    chat = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => chat.render(createElement(Chat)));
    await show(idle);
    // Past the reload that follows a start.
    await wait(2500);
  });
  afterEach(async () => {
    await act(async () => chat.unmount());
    mocks.files = before;
  });

  it("shows and offers to fix one while no run is going", async () => {
    await fails("Boom");
    expect(banner()).toContain("Boom");
    expect(published).toEqual({ count: 1, fix: expect.any(Function) });
  });

  // The run's own ending is not known here: done, failed and stopped all end it the same way.
  it("keeps them out while it writes, loads the page once when it ends, and shows only what comes after", async () => {
    await show(running);
    await show(running, edited);
    await fails("Half-written");
    expect(banner()).toBeUndefined();
    expect(published).toEqual({ count: 0, fix: null });

    const written = frame();
    await show(idle);
    expect(banner()).toBeUndefined();
    expect(published.count).toBe(0);
    expect(document.querySelector('[role="status"][aria-label="Agents at work"]')).not.toBeNull();
    await wait(1000);
    const reloaded = frame();
    expect(reloaded).not.toBe(written);
    expect(banner()).toBeUndefined();
    expect(published.count).toBe(0);

    await wait(5000);
    expect(frame()).toBe(reloaded);
    await fails("Still broken");
    expect(published).toEqual({ count: 1, fix: expect.any(Function) });
  });

  it("keeps a dev server's build error back until that reload too", async () => {
    const appError = { kind: "build", message: "Failed to resolve import" };
    await show(running);
    await show(running, edited, { appError });
    expect(published.count).toBe(0);
    await show(idle, edited, { appError });
    expect(published.count).toBe(0);
    await wait(1000);
    expect(published.count).toBe(1);
  });

  it("leaves the page alone after a run that changed nothing", async () => {
    const page = frame();
    await show(running);
    await show(idle);
    await wait(5000);
    expect(frame()).toBe(page);
  });

  it("shows the errors anyway when the last files never reach the preview", async () => {
    await show(running);
    await show(running, edited);
    await show(idle, edited, { syncedFiles: before });
    await fails("Stuck");
    await wait(29_000);
    expect(published.count).toBe(0);
    await wait(1000);
    expect(published.count).toBe(1);
  });

  it("starts no fix by itself while the last files are on their way, and loads the page once they are there", async () => {
    await show(running);
    await show(running, edited);
    await show(idle, edited, { syncedFiles: before });
    await fails("x is not a function");
    const halfWritten = frame();
    await wait(45_000);
    expect(banner()).toContain("x is not a function");
    expect(frame()).toBe(halfWritten);
    await show(idle, edited);
    await wait(1000);
    expect(frame()).not.toBe(halfWritten);
    expect(published.count).toBe(0);
  });
});
