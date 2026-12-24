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
  start: vi.fn(async () => {}),
  approve: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
}));
vi.mock("../hooks/use-bots", () => ({ useBotsOff: () => false }));
vi.mock("../hooks/use-pipelines", () => ({
  usePipelines: () => harness.pipelines,
  useCreatePipeline: () => harness.create,
  useUpdatePipeline: () => harness.update,
  useRemovePipeline: () => harness.remove,
  useEndPipelineRun: () => harness.end,
}));
vi.mock("../requests", () => ({
  startPipeline: harness.start, approvePipelineStage: harness.approve, stopBotRun: harness.stop,
  requestError: async () => "This project already has a run in progress.",
}));

import { type PipelineView, Pipelines } from "./bot-pipelines";

const id = <T extends "bots" | "botRuns" | "botPipelines" | "botPipelineRuns">(value: string) => value as Id<T>;
const bots = [{ _id: id<"bots">("b1"), name: "Write" }, { _id: id<"bots">("b2"), name: "Check" }];
const stages = bots.map(({ _id: botId, name }) => ({ botId, name }));
const pipeline = (state?: NonNullable<PipelineView["run"]>["state"], more: { enabled?: boolean; reason?: string } = {}): PipelineView => ({
  _id: id<"botPipelines">("p1"), name: "Release", enabled: more.enabled ?? true, stages,
  run: state ? {
    _id: id<"botPipelineRuns">("r1"), state, reason: more.reason,
    stages: [
      { ...stages[0], runId: id<"botRuns">("run1"), conversationId: undefined },
      { ...stages[1], runId: undefined, conversationId: undefined },
    ],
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
  expect(harness.start).toHaveBeenCalledTimes(1);
});

it("keeps the request id after a failed press, and says why it failed", async () => {
  harness.start.mockRejectedValueOnce(new Error("lost"));
  await show([pipeline()]);
  await click("Start Release");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("already has a run");
  await click("Start Release");
  const [first, second] = harness.start.mock.calls as unknown as [string, string][];
  expect(second).toEqual(first);
});

it("waits for the owner, who approves the stage they looked at or ends the run", async () => {
  await show([pipeline("waiting", { reason: "This bot is switched off." })]);
  expect(host.textContent).toContain("Waits for your approval");
  expect(host.textContent).toContain("This bot is switched off.");
  expect(harness.approve).not.toHaveBeenCalled();
  await click("Approve and start Check");
  expect(harness.approve).toHaveBeenCalledWith("r1", "run1", "");
  await click("End here");
  expect(harness.end).toHaveBeenCalledWith({ pipelineRunId: "r1" });
});

it.each(["starting", "running", "completed", "failed", "stopped", "ended"] as const)("offers no approval when %s", async (state) => {
  await show([pipeline(state)]);
  expect(button("Approve and start Check")).toBeUndefined();
  expect(button("Stop") !== undefined).toBe(state === "running");
});
