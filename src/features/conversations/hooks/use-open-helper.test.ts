// @vitest-environment happy-dom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { useChatStore } from "../store/use-chat-store";
import type { SwarmTask } from "../swarm-status";

const data = vi.hoisted(() => ({ tasks: undefined as unknown[] | undefined }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("./use-agent-tasks", () => ({ useAgentTasks: (id: string | null) => (id ? data.tasks : undefined) }));

import { closeHelper, openHelper, type OpenHelper, useOpenHelper } from "./use-open-helper";

const messageId = "m1" as Id<"messages">;
const messages = [{ _id: messageId, mode: "swarm" }] as Doc<"messages">[];
const task = (id: string, more: Partial<SwarmTask> = {}) => ({ _id: id, taskId: id, role: "worker", title: id, ...more }) as SwarmTask;
const rowId = (id: string) => id as Id<"agentTasks">;

let root: Root;
let open: OpenHelper | null;
const seen = (helper: OpenHelper | null) => {
  open = helper;
};
const Chat = ({ list }: { list?: Doc<"messages">[] }) => {
  const helper = useOpenHelper(list);
  useEffect(() => seen(helper));
  return null;
};
const render = (list?: Doc<"messages">[]) => act(async () => root.render(createElement(Chat, { list })));
const shown = () => open?.path.map(({ _id }) => _id);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState(null, "", "/projects/p1?engine=x");
  data.tasks = [task("lead", { role: "sub-orchestrator" }), task("child", { parentTaskId: "lead" }), task("hero")];
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("goes back in the history to where the helper was opened, and replaces the address otherwise", async () => {
  const goBack = vi.spyOn(window.history, "back").mockImplementation(() => {});
  await render(messages);
  expect(shown()).toBeUndefined();
  openHelper(messageId, rowId("lead"));
  openHelper(messageId, rowId("child"));
  await render(messages);
  expect(shown()).toEqual(["lead", "child"]);
  open!.back();
  expect(goBack).toHaveBeenCalledOnce();

  // Opened straight from the board: its lead was not the page before.
  closeHelper();
  openHelper(messageId, rowId("child"));
  await render(messages);
  open!.back();
  expect(goBack).toHaveBeenCalledOnce();
  await render(messages);
  expect(shown()).toEqual(["lead"]);
  open!.back();
  expect(window.location.search).toBe("?engine=x");
});

it("waits for the data, then leaves a helper that is not in this chat", async () => {
  window.history.replaceState(null, "", "/projects/p1?helper=m1.hero");
  data.tasks = undefined;
  await render(undefined);
  await render(messages);
  expect(open).toBeNull();
  expect(window.location.search).toBe("?helper=m1.hero");
  data.tasks = [task("hero")];
  await render(messages);
  expect(shown()).toEqual(["hero"]);
  // The message was deleted, or another chat is open.
  await render([]);
  expect(open).toBeNull();
  expect(window.location.search).toBe("");
});

it("leaves the helper when a chat is picked, also the open one", async () => {
  await render(messages);
  openHelper(messageId, rowId("hero"));
  useChatStore.getState().selectConversation("p1", "c1" as Id<"conversations">);
  expect(window.location.search).toBe("?engine=x");
});
