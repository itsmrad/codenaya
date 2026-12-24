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
vi.mock("convex/react", async (original) => ({ ...(await original<object>()), useQuery: (query: Parameters<typeof getFunctionName>[0]) => mocks.results[getFunctionName(query)], useMutation: () => async () => undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/projects/p", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/features/sandbox-preview/hooks/use-sandbox", () => ({
  useSandbox: ({ enabled }: { enabled: boolean }) => {
    mocks.sandboxEnabled.push(enabled);
    return mocks.sandbox;
  },
}));
vi.mock("../hooks/use-files", () => ({ useFilesWithContent: () => mocks.files }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
// Lays out by measuring, which this DOM can't.
vi.mock("allotment", () => {
  const Box = ({ children }: { children?: ReactNode }) => createElement("div", null, children);
  return { Allotment: Object.assign(Box, { Pane: Box }) };
});

import type { Id } from "../../../../convex/_generated/dataModel";
import { PreviewView } from "./preview-view";

const checkRunning = vi.fn(async () => {});
const running = (previewUrl: string) => ({
  status: "running", previewUrl, sandboxId: "sbx_1", error: null, errorKind: null, appError: null, phase: null, terminalOutput: "",
  restart: () => {}, recoverDevServer: async () => "unavailable", checkRunning,
});
let root: ReturnType<typeof createRoot>;
const render = (previewUrl: string, firstBuild = false) => {
  mocks.sandbox = running(previewUrl);
  return act(async () => root.render(createElement(PreviewView, {
    projectId: "p" as Id<"projects">, firstBuild, visible: true, onOpenEnvVars: () => {}, onElementPicked: () => {},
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
      key: errorKind, projectId: "p" as Id<"projects">, firstBuild: false, visible: true, onOpenEnvVars: () => {}, onElementPicked: () => {},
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
