// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

const harness = vi.hoisted(() => ({
  pipelines: [] as unknown[],
  create: vi.fn(async () => "new"),
  update: vi.fn(async () => null),
  remove: vi.fn(async () => null),
  end: vi.fn(async () => null),
  start: vi.fn(async (): Promise<string | null> => null),
  decide: vi.fn(async () => {}),
  push: vi.fn(),
  stop: vi.fn(async () => {}),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: harness.push }) }));
vi.mock("../hooks/use-bots", () => ({ useBotsOff: () => false }));
vi.mock("../hooks/use-pipelines", () => ({
  usePipelines: () => harness.pipelines,
  useCreatePipeline: () => harness.create,
  useUpdatePipeline: () => harness.update,
  useRemovePipeline: () => harness.remove,
  useEndPipelineRun: () => harness.end,
}));
vi.mock("../requests", () => ({
  createPipelinePress: () => harness.start, decidePipelineStage: harness.decide, stopBotRun: harness.stop,
  requestError: async () => "This project already has a run in progress.",
}));

import { type PipelineView, Pipelines } from "./bot-pipelines";

const id = <T extends "bots" | "botRuns" | "botPipelines" | "botPipelineRuns">(value: string) => value as Id<T>;
const bots = [{ _id: id<"bots">("b1"), name: "Write" }, { _id: id<"bots">("b2"), name: "Check" }];
const stages = bots.map(({ _id: botId, name }) => ({ botId, name, instruction: `${name} it` }));
const pipeline = (state?: NonNullable<PipelineView["run"]>["state"], more: { enabled?: boolean; reason?: string; canSendBack?: boolean } = {}): PipelineView => ({
  _id: id<"botPipelines">("p1"), name: "Release", enabled: more.enabled ?? true, stages,
  run: state ? {
    _id: id<"botPipelineRuns">("r1"), state, reason: more.reason, canSendBack: more.canSendBack ?? true,
    stages: [{ botId: bots[0]._id, name: "Write", runId: id<"botRuns">("run1"), conversationId: "c1" as Id<"conversations"> }, { botId: bots[1]._id, name: "Check", runId: undefined, conversationId: undefined }],
  } : null,
});

let root: Root;
let host: HTMLElement;
const show = (pipelines: PipelineView[], of = bots) => {
  harness.pipelines = pipelines;
  return act(async () => root.render(createElement(Pipelines, { projectId: "p" as Id<"projects">, bots: of })));
};
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((one) => (one.getAttribute("aria-label") ?? one.textContent)?.trim() === name);
const click = (name: string) => act(async () => button(name)!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("is not there until the project has two bots", async () => {
  await show([], bots.slice(0, 1));
  expect(host.textContent).toBe("");
  await show([]);
  expect(button("New pipeline")).toBeDefined();
});

it("starts only when it is on and nothing of it is going", async () => {
  await show([pipeline(undefined, { enabled: false })]);
  await click("Start Release");
  await show([pipeline("waiting")]);
  await click("Start Release");
  expect(harness.start).not.toHaveBeenCalled();
  await show([pipeline("completed")]);
  await click("Start Release");
  // The run on screen, so an answer with it is not taken for a new start.
  expect(harness.start.mock.calls).toEqual([["r1"]]);
});

it("says why a press failed, until the next one starts it", async () => {
  harness.start.mockResolvedValueOnce("This project already has a run in progress.");
  await show([pipeline()]);
  await click("Start Release");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("already has a run");
  await click("Start Release");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it("waits for the owner, who approves the stage they looked at or ends the run", async () => {
  await show([pipeline("waiting", { reason: "This bot is switched off." })]);
  expect(host.textContent).toContain("Waits for your approval");
  expect(host.textContent).toContain("This bot is switched off.");
  expect(harness.decide).not.toHaveBeenCalled();
  await click("Open the chat of Write");
  expect(harness.push).toHaveBeenCalledWith("/projects/p");
  await click("Approve and start Check");
  expect(harness.decide).toHaveBeenCalledWith("r1", { runId: "run1", note: "" });
  await click("End here");
  expect(harness.end).toHaveBeenCalledWith({ pipelineRunId: "r1" });
});

it.each(["starting", "running", "completed", "failed", "stopped", "ended"] as const)("offers no approval when %s", async (state) => {
  await show([pipeline(state)]);
  expect(button("Approve and start Check")).toBeUndefined();
  expect(button("Stop") !== undefined).toBe(state === "running");
});

const write = (box: HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});

it("sends a stage back only with a note", async () => {
  await show([pipeline("waiting")]);
  await click("Send back to Write");
  expect(harness.decide).not.toHaveBeenCalled();
  const note = host.querySelector("textarea")!;
  expect(document.activeElement).toBe(note);
  expect(note.getAttribute("aria-invalid")).toBe("true");
  await write(note, "Shorter");
  await click("Send back to Write");
  expect(harness.decide).toHaveBeenCalledWith("r1", { runId: "run1", note: "Shorter", sendBack: true });
  await show([pipeline("waiting", { canSendBack: false })]);
  expect(button("Send back to Write")).toBeUndefined();
});

it("edits the stages: at least two, at most six, each with its instruction", async () => {
  await show([pipeline()]);
  await click("Edit Release");
  const dialog = document.querySelector('[role="dialog"]')!;
  const inDialog = (name: string) =>
    [...dialog.querySelectorAll("button")].find((one) => (one.getAttribute("aria-label") ?? one.textContent)?.trim() === name);
  const press = (name: string) => act(async () => inDialog(name)!.click());
  expect(inDialog("Remove stage 1")).toBeUndefined();
  for (let i = 2; i < 6; i++) await press("Add a stage");
  expect(inDialog("Add a stage")).toBeUndefined();
  await press("Save");
  expect(dialog.textContent).toContain("Pick a bot for every stage");
  for (let i = 6; i > 2; i--) await press(`Remove stage ${i}`);
  await write(dialog.querySelectorAll("textarea")[1], "Look for typos");
  await press("Save");
  expect(harness.update).toHaveBeenCalledWith({
    pipelineId: "p1", name: "Release",
    stages: [{ botId: "b1", instruction: "Write it" }, { botId: "b2", instruction: "Look for typos" }],
  });
});
