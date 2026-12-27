// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { useChatStore } from "../store/use-chat-store";
import type { SwarmTask } from "../swarm-status";

const stopTask = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("convex/react", async (original) => ({ ...(await original<object>()), useMutation: () => stopTask }));

import { SwarmTaskActions } from "./swarm-task-panel";

const message: Doc<"messages"> = {
  _id: "message" as Id<"messages">, _creationTime: 0, projectId: "p1" as Id<"projects">,
  conversationId: "c2" as Id<"conversations">, role: "assistant", content: "", status: "processing", mode: "swarm",
};
const task: SwarmTask = {
  _id: "row" as Id<"agentTasks">, _creationTime: 0, taskId: "hero", role: "worker", title: "Hero section", model: "Haiku", status: "running",
  brief: "Build the hero. ".repeat(20), ownedPaths: ["src/hero.tsx", "src/hero"], steps: [], updatedAt: 0,
};

let root: Root;
let host: HTMLElement;
const button = (name: string) => [...document.querySelectorAll("button")].find((element) => element.textContent?.trim() === name)!;
const click = (name: string) => act(async () => button(name).click());
const render = (node: Parameters<Root["render"]>[0]) => act(async () => root.render(node));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  stopTask.mockReset().mockResolvedValue(null);
  toast.error.mockClear();
  useChatStore.setState({ queuedMessage: null, sendPending: false });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("stops only the clicked helper, and says why when it can't", async () => {
  await render(createElement(SwarmTaskActions, { task, message }));
  await click("Stop this helper");
  expect(stopTask.mock.calls).toEqual([[{ agentTaskId: "row" }]]);
  expect(toast.error).not.toHaveBeenCalled();

  stopTask.mockRejectedValue(new ConvexError({ code: "NOT_FOUND", message: "Task not found" }));
  await click("Stop this helper");
  expect(toast.error).toHaveBeenCalledWith("Task not found");
  expect(button("Stop this helper").disabled).toBe(false);
});

it("sends a correction, and keeps the text until it is sent", async () => {
  await render(createElement(SwarmTaskActions, { task: { ...task, status: "done" }, message: { ...message, status: "completed" } }));
  await click("Repeat or correct");
  const box = document.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Use a dark photo");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Send correction");

  const { queuedMessage, finishQueuedMessage } = useChatStore.getState();
  expect(queuedMessage).toMatchObject({ projectId: "p1", text: expect.stringContaining("What should change:\nUse a dark photo") });
  expect(document.querySelector("textarea")).toBeNull();
  // One at a time: this message is still on its way.
  expect(button("Repeat or correct").disabled).toBe(true);

  await act(async () => finishQueuedMessage("blocked"));
  await click("Repeat or correct");
  expect(document.querySelector("textarea")!.value).toBe("Use a dark photo");
});

it.each([
  ["running", "processing", "Stop this helper"], ["queued", "processing", "Stop this helper"], ["done", "processing", undefined],
  ["error", "processing", undefined], ["done", "completed", "Repeat or correct"], ["error", "cancelled", "Repeat or correct"],
] as const)("offers a %s helper of a %s run: %s", async (status, parent, action) => {
  await render(createElement(SwarmTaskActions, { task: { ...task, status }, message: { ...message, status: parent } }));
  expect([...document.querySelectorAll("button")].map((element) => element.textContent?.trim())).toEqual(action ? [action] : []);
  expect(host.textContent?.includes("when the whole run is over")).toBe(!action);
});

it("says that a stopped helper still finishes its step", async () => {
  await render(createElement(SwarmTaskActions, { task: { ...task, status: "error", stoppedByUser: true }, message }));
  expect(host.textContent).toContain("Its current step still finishes.");
});
