// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ProjectsGrid } from "../components/projects-grid";
import { useMarkProjectSeen } from "./use-project-marks";

const data = vi.hoisted(() => ({ waiting: [] as unknown, running: false }));
vi.mock("convex/react", () => ({ useQueries: () => ({ waiting: data.waiting }) }));
vi.mock("@/features/conversations/hooks/use-conversations", () => ({ useRunState: () => ({ isRunning: data.running }) }));
vi.mock("next/link", () => ({ default: ({ children }: { children: ReactNode }) => createElement("a", null, children) }));
vi.mock("@/components/project-cover", () => ({ ProjectCover: () => null }));
vi.mock("../components/project-actions", () => ({ ProjectActionsMenu: () => null, RenameProjectDialog: () => null, DeleteProjectDialog: () => null }));

const KEY = "codenaya:projects-seen";
type Projects = Parameters<typeof ProjectsGrid>[0]["projects"];
const project = (fields: object) => [{ _id: "p1", name: "Shop", updatedAt: 0, ...fields }] as unknown as Projects;
const seenAt = () => (JSON.parse(localStorage.getItem(KEY) ?? "null") as { at: Record<string, number> } | null)?.at.p1;

let root: Root;
let host: HTMLElement;
let visibility: DocumentVisibilityState;
const render = (node: ReactNode) => act(async () => root.render(node));
const card = async (fields: object) => {
  await render(createElement(ProjectsGrid, { projects: project(fields) }));
  return host.querySelector("a")!.textContent;
};
const Page = () => {
  useMarkProjectSeen("p1" as Parameters<typeof useMarkProjectSeen>[0]);
  return null;
};
const setVisibility = (next: DocumentVisibilityState) => {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ now: 1_000 });
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  data.waiting = [];
  data.running = false;
  // Node's own `localStorage` global hides the DOM's and is undefined here.
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("marks a run that finished after this browser started keeping track, not an older one", async () => {
  expect(await card({ lastRun: "done", runFinishedAt: 500 })).not.toContain("New");
  expect(await card({ lastRun: "done", runFinishedAt: 1_500 })).toContain("DoneNew since you last opened it");
  expect(await card({ lastRun: "failed", runFinishedAt: 1_500 })).toContain("Run failedNew");
  expect(await card({ lastRun: "running", runFinishedAt: 1_500 })).not.toContain("New");
});

it("drops the mark once the project was opened after the run", async () => {
  localStorage.setItem(KEY, JSON.stringify({ since: 0, at: { p1: 2_000 } }));
  expect(await card({ lastRun: "done", runFinishedAt: 1_500 })).not.toContain("New");
  expect(await card({ lastRun: "done", runFinishedAt: 2_500 })).toContain("New");
});

it("says a project needs you until its question lapses, over its run status", async () => {
  data.waiting = [{ projectId: "p1", expiresAt: 3_000 }];
  expect(await card({ lastRun: "running" })).toContain("Needs you");
  expect(host.textContent).not.toContain("Running");
  await act(() => vi.advanceTimersByTimeAsync(3_000));
  expect(host.textContent).not.toContain("Needs you");
  expect(host.textContent).toContain("Running");
});

it("does not let a failed import, which never clears, hide what is newer", async () => {
  const failed = { importStatus: "failed" };
  expect(await card({ ...failed, lastRun: "running" })).toContain("Running");
  expect(await card({ ...failed, lastRun: "done", runFinishedAt: 1_500 })).toContain("DoneNew");
  expect(await card({ ...failed, lastRun: "done", runFinishedAt: 500 })).toContain("Import failed");
  data.waiting = [{ projectId: "p1", expiresAt: 3_000 }];
  expect(await card({ ...failed, lastRun: "running" })).toContain("Needs you");
});

it("shows the card without marks when the lookup fails", async () => {
  data.waiting = new Error("down");
  expect(await card({ lastRun: "running" })).toContain("Running");
});

it("counts the project as seen while its page is on screen", async () => {
  await render(createElement(Page));
  expect(seenAt()).toBe(1_000);
  vi.setSystemTime(2_000);
  setVisibility("hidden");
  expect(seenAt()).toBe(2_000);
  // Closed while hidden: what finished meanwhile stays new.
  vi.setSystemTime(3_000);
  await render(null);
  expect(seenAt()).toBe(2_000);
});

it("does not count a page opened in a background tab until it is looked at", async () => {
  visibility = "hidden";
  await render(createElement(Page));
  expect(seenAt()).toBeUndefined();
  setVisibility("visible");
  expect(seenAt()).toBe(1_000);
  vi.setSystemTime(2_000);
  await render(null);
  expect(seenAt()).toBe(2_000);
});

it("counts a run that ends on screen as seen, not one that ends while hidden", async () => {
  data.running = true;
  await render(createElement(Page));
  vi.setSystemTime(2_000);
  data.running = false;
  await render(createElement(Page));
  expect(seenAt()).toBe(2_000);

  data.running = true;
  await render(createElement(Page));
  setVisibility("hidden");
  vi.setSystemTime(3_000);
  data.running = false;
  await render(createElement(Page));
  expect(seenAt()).toBe(2_000);
});
