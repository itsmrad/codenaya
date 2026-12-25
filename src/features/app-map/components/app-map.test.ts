// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useChatStore } from "@/features/conversations/store/use-chat-store";

import type { Id } from "../../../../convex/_generated/dataModel";
import { AppMap } from "./app-map";

const state = vi.hoisted(() => ({ query: vi.fn(), run: null as unknown, rows: [] as unknown[] }));
const client = vi.hoisted(() => ({ query: (...args: unknown[]) => state.query(...args) }));
vi.mock("convex/react", () => ({ useConvex: () => client }));
vi.mock("@/features/projects/hooks/use-files", () => ({ useFiles: () => state.rows }));
vi.mock("@/features/conversations/hooks/use-conversations", () => ({ useActiveRun: (id: unknown) => (id ? state.run : undefined) }));

const row = (id: string, name: string, parentId?: string, type = "file") => ({ _id: id, name, parentId, type });
const running = (...steps: object[]) => ({ steps: steps.map((step, i) => ({ id: `${i}`, kind: "tool", startedAt: 1, ...step })) });
const onOpenFile = vi.fn();
const onShowChat = vi.fn();
let root: Root;
let host: HTMLElement;

const show = (visible = true) =>
  act(async () => root.render(createElement(AppMap, { projectId: "p" as Id<"projects">, visible, onOpenFile, onShowChat })));
const button = (name: string) => [...host.querySelectorAll("button")].find(({ textContent }) => textContent?.includes(name))!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.rows = [row("src", "src", undefined, "folder"), row("app", "App.tsx", "src"), row("api", "api.ts", "src")];
  state.run = null;
  state.query.mockReset().mockResolvedValue([{ _id: "app", content: 'import "./api";' }, { _id: "api", content: "" }]);
  onOpenFile.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("draws the import and opens a file", async () => {
  await show();
  expect(host.querySelectorAll("path[stroke=currentColor]")).toHaveLength(1);
  expect(button("App.tsx").textContent).toContain("Imports 1, used by 0.");
  await act(async () => button("api.ts").click());
  expect(onOpenFile).toHaveBeenCalledWith("api");
  await act(async () => button("List").click());
  expect(host.textContent).toContain("Used by App.tsx");
});

it("reads the texts when it opens and when a run ends, and never during the run", async () => {
  await show();
  expect(state.query).toHaveBeenCalledTimes(1);
  for (const status of ["running", "done"]) {
    state.run = running({ tool: "writeFiles", targets: ["src/new.ts"], status });
    state.rows = [...state.rows, row(`new-${status}`, status === "running" ? "new.ts" : "newer.ts", "src")];
    await show();
  }
  expect(state.query).toHaveBeenCalledTimes(1);
  // The file is there at once, marked, and the old line stays.
  expect(button("new.ts").querySelector("[aria-label=Changed]")).not.toBeNull();
  expect(host.querySelectorAll("path[stroke=currentColor]")).toHaveLength(1);
  state.run = null;
  await show();
  expect(state.query).toHaveBeenCalledTimes(2);
});

it("tells where a file came from and goes to that message", async () => {
  await show();
  state.query.mockResolvedValue({
    created: { messageId: "m1", conversationId: "c1", text: "Add an API", shown: true },
    lastChanged: { messageId: "m2", conversationId: "c2", text: "Make it faster", shown: true },
    changedSince: true, editsKnown: true, complete: true,
  });
  await act(async () => host.querySelector<HTMLElement>('[aria-label="Where api.ts came from"]')!.click());
  expect(document.body.textContent).toContain("Changed since, by hand or by another action.");
  const link = [...document.querySelectorAll("button")].find(({ textContent }) => textContent === "Make it faster")!;
  await act(async () => link.click());
  expect(onShowChat).toHaveBeenCalled();
  expect(onOpenFile).not.toHaveBeenCalled();
  expect(useChatStore.getState()).toMatchObject({ jumpTarget: { conversationId: "c2", messageId: "m2" }, selectedConversations: { p: "c2" } });
});

it("reads nothing while hidden", async () => {
  await show(false);
  expect(state.query).not.toHaveBeenCalled();
  expect(host.textContent).toBe("");
});

it("shows the files without lines when the texts can't be read", async () => {
  state.query.mockRejectedValue(new Error("offline"));
  await show();
  expect(host.textContent).toContain("The imports could not be read");
  expect(button("App.tsx")).toBeDefined();
});

it("says that a swarm's workers are not marked", async () => {
  state.run = running({ tool: "delegateTasks", targets: ["one", "two"], status: "running" });
  await show();
  expect(host.textContent).toContain("Only the main agent's steps are marked");
});
