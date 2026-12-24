// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ ask: vi.fn(), remove: vi.fn() }));
vi.mock("../utils/ask-github", () => ({ askGithub: mocks.ask }));
vi.mock("convex/react", () => ({ useMutation: () => mocks.remove }));
vi.mock("./github-not-linked-alert", () => ({ GithubNotLinkedAlert: () => null }));
vi.mock("@/features/security/hooks/use-security-gate", () => ({
  useSecurityGate: () => ({ checking: false, pending: null, dismiss: () => {}, guard: (proceed: (ok: boolean) => unknown) => proceed(true) }),
}));
vi.mock("@/features/security/components/security-scan-dialog", () => ({ SecurityScanDialog: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import type { Id } from "../../../../convex/_generated/dataModel";
import { SecondRepository } from "./second-repository";

const LINKED = {
  folderId: "f1" as Id<"files">, path: "api", ready: true,
  sync: { repo: "octocat/api", branch: "main", lastSyncedSha: "a0", lastSyncedAt: 1 },
};
let host: HTMLDivElement;
let root: Root;

const button = (name: string) => {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].filter((element) => element.textContent?.trim() === name).at(-1);
  if (!found) throw new Error(`No button "${name}"`);
  return found;
};
const draw = (props: object = {}) =>
  act(async () => root.render(createElement(SecondRepository, { projectId: "p1" as Id<"projects">, linked: undefined, disabled: false, ...props })));
const type = (label: string, value: string) =>
  act(async () => {
    const id = [...document.querySelectorAll("label")].find((element) => element.textContent === label)!.htmlFor;
    const input = document.getElementById(id) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.ask.mockReset().mockResolvedValue({ data: {} });
  mocks.remove.mockReset().mockResolvedValue(null);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test("adds a repository into a folder named after it, unless another name is typed", async () => {
  await draw();
  await act(async () => button("Add a second repository").click());
  expect(button("Add repository").disabled).toBe(true);
  await type("Repository", "https://github.com/octocat/api");
  await act(async () => button("Add repository").click());
  expect(mocks.ask.mock.calls[0].slice(0, 2)).toEqual([
    "/api/github/folder", { projectId: "p1", add: { repo: "https://github.com/octocat/api", folder: "api", branch: "" } },
  ]);
});

test("keeps the dialog open with the reason when it is refused", async () => {
  mocks.ask.mockResolvedValue({ error: "The project already has api.", notLinked: false });
  await draw();
  await act(async () => button("Add a second repository").click());
  await type("Repository", "octocat/api");
  await type("Folder name", "backend");
  await act(async () => button("Add repository").click());
  expect(mocks.ask.mock.calls[0][1].add.folder).toBe("backend");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("The project already has api.");
});

test("pushes the folder with the answer to the secret check", async () => {
  await draw({ linked: LINKED });
  await act(async () => button("Push this folder").click());
  expect(mocks.ask.mock.calls[0][1]).toEqual({ projectId: "p1", acknowledged: true });
});

test("removes it only after a confirm that names it", async () => {
  await draw({ linked: LINKED });
  await act(async () => button("Remove").click());
  expect(mocks.remove).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Remove octocat/api from this project?");
  await act(async () => button("Remove repository").click());
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({ projectId: "p1" });
});

test("offers no push of a half-finished import, and nothing while an agent runs", async () => {
  await draw({ linked: { ...LINKED, ready: false } });
  expect(() => button("Push this folder")).toThrow();
  expect(button("Remove").disabled).toBe(false);
  await draw({ linked: LINKED, disabled: true });
  expect(button("Push this folder").disabled).toBe(true);
  expect(button("Remove").disabled).toBe(true);
});
