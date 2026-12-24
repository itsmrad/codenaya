import { describe, expect, it } from "vitest";

import { type ChatReply, canBuildPlan, lastReplyId, replyParts, retryRequest } from "./chat-reply";

const message = (_id: string, role: "user" | "assistant", more: Partial<ChatReply> = {}) =>
  ({ _id, role, content: _id, ...more }) as ChatReply;

const PLAN = "## Steps\n- [ ] Add a page";

describe("canBuildPlan", () => {
  it("is for a plan, not for an answer given in plan mode or a lead chat's reply", () => {
    const plan = message("a", "assistant", { mode: "plan", content: PLAN });
    expect(canBuildPlan(plan, false)).toBe(true);
    expect(canBuildPlan(plan, true)).toBe(false);
    expect(canBuildPlan(message("a", "assistant", { mode: "plan", content: "The page is in app/." }), false)).toBe(false);
    expect(canBuildPlan(message("a", "assistant", { content: PLAN }), false)).toBe(false);
  });
});

describe("a question asked beside a run", () => {
  const chat = [
    message("ask", "user"),
    message("reply", "assistant"),
    message("added", "user", { steeredInto: "reply" as ChatReply["_id"] }),
    message("question", "user", { aside: true }),
    message("answer", "assistant", { aside: true, mode: "plan" }),
  ];

  it("leaves the reply above it the latest of the work", () => {
    expect(lastReplyId(chat)).toBe("reply");
  });

  it("is retried as a question beside the run", () => {
    expect(retryRequest(chat, "answer" as ChatReply["_id"])).toMatchObject({ content: "question", delivery: "aside" });
    expect(retryRequest(chat, "reply" as ChatReply["_id"])).toMatchObject({ content: "ask", delivery: undefined });
  });
});

describe("a stopped reply that had started writing", () => {
  const step = (id: string, words?: true) => ({ id, kind: "thinking" as const, words, text: id, status: "done" as const, startedAt: 0 });
  const stopped = (steps: ChatReply["steps"]) => message("a", "assistant", { status: "cancelled", steps });

  it("keeps its text out of the folded run, and says it was stopped there", () => {
    expect(replyParts(stopped([step("thinking-1"), step("partial-2", true)]))).toEqual({
      steps: [step("thinking-1")],
      keptText: "partial-2",
      note: "The run was stopped here.",
    });
    expect(replyParts(stopped([])).note).toBe("Request cancelled");
    expect(replyParts(stopped([step("thinking-1")])).note).toBeUndefined();
  });
});
