import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import type { AgentStep } from "../agent-steps";
import { rows } from "../run-rows";
import type { SwarmTask } from "../swarm-status";

const waiting = vi.hoisted(() => ({ rows: [] as { agentTaskId?: string; expiresAt: number }[] }));
vi.mock("@/features/integrations/hooks/use-run-questions", () => ({ useWaitingQuestions: () => waiting.rows }));
vi.mock("@/hooks/use-now", () => ({ useNow: () => 61_000 }));

import { HelperList, helpersInRun } from "./helper-list";

const message: Doc<"messages"> = {
  _id: "message" as Id<"messages">, _creationTime: 0, projectId: "project" as Id<"projects">,
  conversationId: "conversation" as Id<"conversations">, role: "assistant", content: "", status: "processing", mode: "swarm",
};
const task = (id: string, more: Partial<SwarmTask> = {}): SwarmTask => ({
  _id: id as Id<"agentTasks">, _creationTime: 0, brief: `Brief of ${id}`, ownedPaths: [`src/${id}.tsx`], taskId: id, role: "worker",
  title: `Part ${id}`, model: "Haiku 5.5", status: "running", steps: [], startedAt: 1_000, updatedAt: 1_000, ...more,
});
const lead = task("lead", { role: "sub-orchestrator" });
const child = task("child", { parentTaskId: "lead" });
const list = (props: Partial<Parameters<typeof HelperList>[0]> = {}) =>
  renderToStaticMarkup(createElement(HelperList, { message, tasks: [lead, child, task("hero")], ...props }));
const names = (html: string) => [...html.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map(([, name]) => name);

beforeEach(() => {
  waiting.rows = [];
});

describe("HelperList", () => {
  it("has one line for each helper the run called, and a lead's workers only as a number", () => {
    expect(names(list())).toEqual(["Open Part lead, 1 worker, Running", "Open Part hero, Running"]);
    expect(names(list({ lead }))).toEqual(["Open Part child, Running"]);
    expect(names(list({ showWorkers: true }))).toEqual(["Open Part lead, 1 worker, Running", "Open Part child, Running", "Open Part hero, Running"]);
  });

  it("shows no brief, file or model", () => {
    expect(list({ showWorkers: true })).not.toMatch(/Brief of|\.tsx|Haiku/);
  });

  it("says each state once to a screen reader, and never its clock", () => {
    const html = list({ tasks: [task("hero")] });
    expect(html).toContain('<span aria-live="polite" className="sr-only">Part hero: Running</span>'.replace("className", "class"));
    const heard = html.replace(/<span aria-hidden="true"[\s\S]*?<\/button>/g, "");
    expect(html).toContain("1:00");
    expect(heard).not.toContain("1:00");
  });

  it.each([
    [{ status: "queued", startedAt: undefined }, "processing", "Queued"], [{ status: "done", endedAt: 5_000 }, "processing", "Done"],
    [{ status: "error" }, "processing", "Failed"], [{ status: "error", stoppedByUser: true }, "processing", "Stopped"],
    [{ status: "running" }, "cancelled", "Cancelled"],
  ] as const)("reads %j under a %s run as %s", (more, status, label) => {
    expect(names(list({ tasks: [task("hero", more)], message: { ...message, status } }))).toEqual([`Open Part hero, ${label}`]);
  });

  it("says who waits for an answer, also when it is a lead's worker, until the question lapses", () => {
    waiting.rows = [{ agentTaskId: "child", expiresAt: 62_000 }];
    expect(names(list())).toEqual(["Open Part lead, 1 worker, Needs your answer", "Open Part hero, Running"]);
    waiting.rows = [{ agentTaskId: "child", expiresAt: 61_000 }, { expiresAt: 99_000 }];
    expect(names(list())).toEqual(["Open Part lead, 1 worker, Running", "Open Part hero, Running"]);
  });
});

it("gives a run no links until it called someone", () => {
  expect(helpersInRun(message, undefined, [])).toBeUndefined();
  expect(helpersInRun(message, [], [])).toBeUndefined();
  expect(helpersInRun(message, [lead, child], [], child)).toBeUndefined();
  expect(helpersInRun(message, [lead, child], [], lead)).toHaveLength(1);
});

it("links what became of a helper to its window, in the place where the run heard of it", () => {
  const steps: AgentStep[] = [
    { id: "said", kind: "thinking", words: true, text: "I started two.", status: "done", startedAt: 10 },
    { id: "helper-hero", kind: "thinking", words: true, text: "Part hero finished", agentTaskId: "hero" as Id<"agentTasks">, status: "done", startedAt: 20 },
    { id: "answer", kind: "thinking", words: true, text: "Yes.", status: "done", startedAt: 30 },
  ];
  const added = helpersInRun(message, [lead, child, task("hero")], steps)!;
  expect(added.map(({ id, at }) => [id, at])).toEqual([["helpers", 0], ["helper-hero", 20]]);
  expect(renderToStaticMarkup(added[1].node)).toMatch(/^<button.*Part hero finished/);
  // Said once: by the link, not by the step it stands for.
  expect(rows({ steps, added }, false).map((row) => row.key)).toEqual(["helpers", "said", "helper-hero", "answer"]);
});
