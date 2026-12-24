// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  sandbox: {} as Record<string, unknown>,
  files: [{ _id: "f", name: "package.json", type: "file", content: "{}" }],
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));
vi.mock("convex/react", async (original) => ({ ...(await original<object>()), useQuery: () => undefined, useMutation: () => async () => undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => "/projects/p", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/features/sandbox-preview/hooks/use-sandbox", () => ({ useSandbox: () => mocks.sandbox }));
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
const render = (previewUrl: string) => {
  mocks.sandbox = running(previewUrl);
  return act(async () => root.render(createElement(PreviewView, {
    projectId: "p" as Id<"projects">, firstBuild: false, visible: true, onOpenEnvVars: () => {}, onElementPicked: () => {},
  })));
};
const loadFrame = () => act(async () => { document.querySelector("iframe")!.dispatchEvent(new Event("load")); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // The DOM logs that it loads no frame.
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers();
  checkRunning.mockClear();
  mocks.toast.error.mockClear();
  mocks.toast.success.mockClear();
  mocks.toast.warning.mockClear();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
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
