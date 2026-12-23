import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), query: vi.fn(), mutation: vi.fn(), dispatch: vi.fn(), cancel: vi.fn() }));

vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/convex-client", () => ({
  convex: { query: mocks.query, mutation: mocks.mutation },
}));

vi.mock("@/lib/message-processor", () => ({
  dispatchProcessMessageOrFail: mocks.dispatch,
  cancelProcessingMessage: mocks.cancel,
}));
vi.mock("@/features/ai-providers/server/resolve-run-model", async (original) => ({
  ...(await original<object>()),
  requireModelChoice: async () => ({ runModel: { modelId: "m", label: "M" } }),
}));

import { resetRateLimits } from "@/lib/rate-limit";

import { POST } from "./route";

const element = { tag: "h1", text: "Hello", domPath: "main > h1", outerHTML: "<h1>Hello</h1>" };

describe("POST /api/messages elements (#227)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRateLimits();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "internal");
    mocks.auth.mockResolvedValue({ userId: "user_1" });
  });

  it("returns 400 for more than 3 elements, before touching Convex", async () => {
    const res = await POST(
      new Request("http://localhost/api/messages", {
        method: "POST",
        body: JSON.stringify({
          conversationId: "c1",
          message: "make this red",
          model: { modelId: "auto" },
          elements: Array(4).fill(element),
        }),
      }),
    );

    expect(res.status).toBe(400);
    expect(Object.keys((await res.json()).details)).toEqual(["elements"]);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.mutation).not.toHaveBeenCalled();
  });
});

describe("POST /api/messages stops the project's other runs", () => {
  let botRunIds: string[];
  const calls: string[] = [];

  beforeEach(() => {
    vi.resetAllMocks();
    resetRateLimits();
    calls.length = 0;
    botRunIds = [];
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "internal");
    mocks.auth.mockResolvedValue({ userId: "user_1" });
    mocks.query.mockImplementation(async (ref) => ({
      "system:getOwnedConversation": { _id: "c1", projectId: "p1" },
      "system:getProcessingMessages": [{ _id: "m_old" }],
      "botPolicy:listRunning": botRunIds,
    })[getFunctionName(ref)]);
    mocks.mutation.mockImplementation(async (ref) => {
      calls.push(getFunctionName(ref));
      return "m_new";
    });
    mocks.cancel.mockImplementation(async () => void calls.push("cancel"));
    mocks.dispatch.mockResolvedValue({ backend: "inngest" });
  });

  const send = () =>
    POST(new Request("http://localhost/api/messages", {
      method: "POST",
      body: JSON.stringify({ conversationId: "c1", message: "hi", model: { modelId: "m" } }),
    }));

  it("ends the bot run it found, by id, before cancelling its message", async () => {
    botRunIds = ["run1"];
    expect((await send()).status).toBe(200);
    expect(calls).toEqual(["botRuns:endRun", "cancel", "system:createMessage", "system:createMessage"]);
    expect(mocks.mutation.mock.calls[0][1]).toEqual({
      internalKey: "internal", runId: "run1", end: { status: "stopped", stoppedBy: "user_message" },
    });
    expect(mocks.cancel).toHaveBeenCalledWith({ internalKey: "internal", messageId: "m_old" });
  });

  it("also ends the run of a bot that started while it was looking", async () => {
    const answer = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (ref) => {
      if (getFunctionName(ref) !== "system:getProcessingMessages") return answer(ref);
      await Promise.resolve();
      botRunIds = ["run1"];
      return [{ _id: "m_bot" }];
    });
    await send();
    expect(calls.slice(0, 2)).toEqual(["botRuns:endRun", "cancel"]);
  });

  it("cancels the user's own run as before when no bot is running", async () => {
    expect((await send()).status).toBe(200);
    expect(calls).toEqual(["cancel", "system:createMessage", "system:createMessage"]);
  });
});
