import { describe, expect, it } from "vitest";

import { type ChatReply, canBuildPlan, continueModel, continueRequest, replyEnding, replyParts, lastReplyId, retryRequest } from "./chat-reply";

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

describe("a run that ended early", () => {
  const steps = [{ id: "1", kind: "tool", tool: "writeFiles", targets: ["a.ts"], status: "done", startedAt: 0 }];
  const chat = [
    message("ask", "user", { content: "Add a page" }),
    message("first", "assistant"),
    message("more", "user", { content: "Continue where you stopped." }),
    message("cut", "assistant", { mode: "swarm", status: "completed", ending: "step_limit", content: "Half of it." }),
  ];

  it("continues with the same request, a swarm as a normal build", () => {
    expect(continueRequest(chat, chat[3]._id)).toMatchObject({ content: "Continue where you stopped.", mode: undefined });
  });

  it("goes back past a Continue when the memory was cleared", () => {
    expect(retryRequest(chat, chat[3]._id)?.content).toBe("Continue where you stopped.");
    expect(retryRequest(chat, chat[3]._id, true)?.content).toBe("Add a page");
  });

  it("offers the user's own key where the web offers a purchase", () => {
    const broke = message("broke", "assistant", { status: "completed", ending: "credits", content: "No credits.", steps } as Partial<ChatReply>);
    expect(replyEnding(broke, broke.content)?.action).toMatchObject({ kind: "link", href: "/settings/ai-providers" });
    expect(replyEnding(broke, broke.content, { back: true })?.action.kind).toBe("continue");
  });

  it("has nothing to say under a finished reply", () => {
    expect(replyEnding(message("fine", "assistant", { status: "completed" }), "Done.")).toBeNull();
  });
});

describe("the model of a Continue", () => {
  const reply = { runModel: { modelId: "big", label: "Big" } } as ChatReply;
  const platform = { models: [{ id: "big" }, { id: "small" }], defaultModelId: "small" } as unknown as Parameters<typeof continueModel>[3];

  it("keeps the run's model for a user on Auto, and else leaves it to the picker", () => {
    const agent = { model: { modelId: "small" }, wantsAuto: true };
    expect(continueModel(reply, agent, undefined, platform)).toEqual({ modelId: "big" });
    expect(continueModel(reply, { ...agent, wantsAuto: false }, undefined, platform)).toBeUndefined();
  });
});
