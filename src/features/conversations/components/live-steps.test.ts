import { getFunctionName } from "convex/server";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { type AgentStep, STALLED_RUN_MS } from "../agent-steps";

// A running reply's steps are not on its message, so each view has to add them.
const results = vi.hoisted((): Record<string, unknown> => ({}));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? undefined : results[getFunctionName(query)],
  useQueries: () => ({}),
  useMutation: () => () => undefined,
}));
vi.mock("../hooks/use-checkpoints", () => ({ useRunChanges: () => undefined, useRestoreInfo: () => undefined }));
vi.mock("@/hooks/use-now", () => ({ useNow: () => Date.now() }));
vi.mock("@/components/ui/collapsible", async (original) => ({
  ...(await original<object>()),
  CollapsibleContent: ({ children }: { children: ReactNode }) => children,
}));

import { AssistantMessage } from "./chat-message";
import { ProjectSwarmBoard } from "./project-swarm-board";

const NOW = 2 * STALLED_RUN_MS;
const projectId = "project" as Id<"projects">;
const reply: Doc<"messages"> = {
  _id: "reply" as Id<"messages">, _creationTime: 0, projectId,
  conversationId: "conversation" as Id<"conversations">, role: "assistant", content: "", status: "processing",
};
const writing: AgentStep = { id: "write", kind: "tool", tool: "writeFiles", targets: ["src/hero.tsx"], status: "running", startedAt: NOW - 1_000 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  results["conversations:getActiveRun"] = { messageId: reply._id, steps: [writing], firstBuild: false };
});
afterEach(() => {
  vi.useRealTimers();
  for (const name of Object.keys(results)) delete results[name];
});

it("shows a running reply's live steps in the chat", () => {
  const html = renderToStaticMarkup(createElement(AssistantMessage, { message: reply, isLast: true }));
  expect(html).toContain("hero.tsx");
  expect(html).not.toContain("Taking too long");
});

it("shows the pictures of the tried app once the reply is done", () => {
  delete results["conversations:getActiveRun"];
  const html = (status: "processing" | "completed") => renderToStaticMarkup(createElement(AssistantMessage, {
    message: { ...reply, status, content: "Done.", imageUrls: ["https://files.example/app.jpg"] }, isLast: false,
  }));
  expect(html("completed")).toContain('alt="The app when the agent tried it, picture 1"');
  expect(html("processing")).not.toContain("app.jpg");
});

it("says that a running reply is writing", () => {
  results["conversations:getActiveRun"] = { messageId: reply._id, steps: [], firstBuild: false };
  results["liveText:get"] = { messageId: reply._id, turn: 1, attempt: 0, start: 0, text: "I built" };
  expect(renderToStaticMarkup(createElement(AssistantMessage, { message: reply, isLast: true }))).toContain("Writing…");
});

it("says that a swarm's main agent waits for its helpers, until the last has ended", () => {
  const helper = { _id: "task", _creationTime: 0, taskId: "menu", role: "worker", title: "Menu", status: "running", steps: [], ownedPaths: [], startedAt: 0, updatedAt: 0 };
  const shown = () => renderToStaticMarkup(createElement(AssistantMessage, { message: { ...reply, mode: "swarm" }, isLast: true }));
  results["conversations:getActiveRun"] = undefined;
  results["conversations:getLiveText"] = undefined;
  results["agentTasks:listForMessage"] = [helper];
  expect(shown()).toContain("Waiting for helpers…");
  results["agentTasks:listForMessage"] = [{ ...helper, status: "done" }];
  expect(shown()).toContain("Thinking…");
});

it("counts a running swarm's live steps on the agent board", () => {
  results["conversations:getByProject"] = [{ _id: reply.conversationId }];
  results["conversations:getMessages"] = [{ ...reply, mode: "swarm" }];
  results["conversations:getActiveRun"] = { messageId: reply._id, steps: [{ ...writing, status: "done" }], firstBuild: false };
  results["agentTasks:listForMessage"] = [];
  expect(renderToStaticMarkup(createElement(ProjectSwarmBoard, { projectId, onShowChat: () => {} }))).toContain("1 step done");
});

it("keeps a run that has been quiet for long a running run", () => {
  results["conversations:getActiveRun"] = { messageId: reply._id, steps: [{ ...writing, startedAt: 0 }], firstBuild: false };
  const html = renderToStaticMarkup(createElement(AssistantMessage, { message: reply, isLast: true, onRetry: async () => true }));
  expect(html).toContain('data-run-status="running"');
  expect(html).not.toMatch(/Stopped responding|Taking too long|Stop and retry/);
});

it("a reply shows its checkpoint's number, and none without one", () => {
  const html = (version?: number) => renderToStaticMarkup(createElement(AssistantMessage, {
    message: { ...reply, status: "completed", content: "Done." }, isLast: true, version, onOpenHistory: () => {},
  }));
  expect(html(4)).toContain("Version 4, from before this run. Open version history");
  expect(html()).not.toContain("Open version history");
});
