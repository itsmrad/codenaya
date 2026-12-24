// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock("../utils/ask-github", () => ({ askGithub: mocks.ask }));
vi.mock("@/features/security/hooks/use-security-gate", () => ({
  useSecurityGate: () => ({ checking: false, pending: null, dismiss: () => {}, guard: (proceed: (ok: boolean) => unknown) => proceed(false) }),
}));
vi.mock("@/features/security/components/security-scan-dialog", () => ({ SecurityScanDialog: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import type { Id } from "../../../../convex/_generated/dataModel";
import { GitToolsDialog } from "./git-tools-dialog";

const SYNC = { repo: "octocat/widgets", branch: "main", lastSyncedSha: "a", lastSyncedAt: 1 };
let host: HTMLDivElement;
let root: Root;

const named = (role: string, name: string) => {
  const found = [...document.querySelectorAll<HTMLElement>(role)].find(
    (element) => (element.getAttribute("aria-label") ?? element.textContent)?.trim() === name);
  if (!found) throw new Error(`No ${role} "${name}"`);
  return found;
};
const draw = (props: object = {}) =>
  act(async () => root.render(createElement(GitToolsDialog, {
    projectId: "p1" as Id<"projects">, sync: SYNC, disabled: false, onClose: () => {}, ...props,
  })));
const sent = (url: string) => mocks.ask.mock.calls.filter(([to]) => to === url).map(([, body]) => body);
const openTab = (name: string) =>
  act(async () => { named('[role="tab"]', name).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.ask.mockReset();
  mocks.ask.mockImplementation(async (url: string, body: { action?: string; discard?: string }) => {
    if (url.endsWith("/changes") && !body.discard) {
      return { data: { files: [{ path: "a.ts", change: "changed" }, { path: "b.ts", change: "added" }], total: 2 } };
    }
    if (url.endsWith("/branches") && !body.action) return { data: { current: "main", branches: ["main", "shop"], truncated: false } };
    return { data: {} };
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test("pushes only the files left ticked, and names none when all are", async () => {
  await draw();
  await act(async () => named("button", "Push all files").click());
  await act(async () => document.querySelectorAll<HTMLElement>('li [role="checkbox"]')[1].click());
  await act(async () => named("button", "Push 1 file").click());
  expect(sent("/api/github/push")).toEqual([{ projectId: "p1", paths: undefined }, { projectId: "p1", paths: ["a.ts"] }]);
});

test("discards one file only after a confirm that names it", async () => {
  await draw();
  await act(async () => named("button", "Discard the changes in b.ts").click());
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Discard the changes in b.ts?");
  expect(sent("/api/github/changes")).toHaveLength(1);
  await act(async () => named("button", "Discard changes").click());
  expect(sent("/api/github/changes")).toContainEqual({ projectId: "p1", discard: "b.ts" });
});

test("offers no push of single files while a pull request is open", async () => {
  await draw({ sync: { ...SYNC, pullRequest: { number: 7, url: "", branch: "b", headSha: "c", headAt: 2 } } });
  expect(() => named("button", "Push all files")).toThrow();
  expect(document.body.textContent).toContain("Pull request #7 is open");
});

test("switches to another branch only after a confirm", async () => {
  await draw();
  await openTab("Branches");
  await act(async () => named("button", "Switch to shop").click());
  expect(sent("/api/github/branches")).toEqual([{ projectId: "p1" }]);
  await act(async () => named('[role="alertdialog"] button', "Switch").click());
  expect(sent("/api/github/branches")).toContainEqual({ projectId: "p1", action: "switch", name: "shop" });
});
