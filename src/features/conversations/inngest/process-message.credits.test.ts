import { createHash } from "node:crypto";
/**
 * Credit metering (ADR 0011) in a real `processMessage` run: every inference,
 * the title included, records the run's running totals at the catalog's price.
 */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  catalog: vi.fn(),
  account: vi.fn(),
  entitlement: vi.fn(),
}));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog, mocks.account), mutation: withEntitlement(mocks.mutation, mocks.account, mocks.entitlement) } };
});

import { PLATFORM_UNAVAILABLE_MESSAGE } from "@/features/billing/credits";
import { refusedRunReply } from "../failed-run-reply";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { drive, text, toolCall } from "./process-message.driver";

const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: DEFAULT_CONVERSATION_TITLE }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => [],
  "system:getProjectSkills": () => [],
  "swarm:getSwarmSettings": () => ({ enabled: true, platformMaxDepth: 1 }),
};

const model = (id: string, usdPerMTok: number) => ({
  id,
  name: id,
  vendor: "x",
  provider: "openrouter",
  providerModelId: id,
  vision: false,
  tools: "reported",
  pricing: { mode: "blended", usdPerMTok },
  access: "everyone",
  hidden: false,
});

const CATALOG = {
  models: [model("x-ai/grok-4.7", 10), model("mini", 1)],
  defaultModelId: "x-ai/grok-4.7",
  utilityModelId: "mini",
};

const withUsage = (content: string, prompt_tokens: number, completion_tokens: number) => ({
  ...text(content),
  usage: { prompt_tokens, completion_tokens },
});

const usageRecords = () =>
  mocks.mutation.mock.calls
    .filter(([ref]) => getFunctionName(ref) === "credits:recordRunUsage")
    .map(([, args]) => args);

const claims = () => mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === "credits:claimExecution");

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockResolvedValue(null);
  mocks.catalog.mockReturnValue(CATALOG);
});

describe("processMessage credit metering", () => {
  it("records each coding inference as running totals, at its route's price", async () => {
    await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: withUsage("Built it.", 1_000, 1_000) }, // coding on grok: $0.02
    ]);

    const records = usageRecords();
    // One per inference, then the final one that catches up a failed last record.
    expect(records).toHaveLength(2);
    expect(records[0]).toEqual({
      internalKey: "ik",
      messageId: "m1",
      source: "platform",
      endsCall: true,
      inputTokens: 1_000,
      outputTokens: 1_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0.02,
    });
    expect(records[1]).toEqual(records[0]);
  });

  it("still finishes the run when recording usage fails", async () => {
    mocks.mutation.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "credits:recordRunUsage") throw new Error("Convex down");
      return null;
    });

    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: withUsage("Built it.", 1, 1) },
    ]);

    expect(outcome.finalType).toBe("function-resolved");
  });

  it("sends usage that could not be recorded once more when the run then fails", async () => {
    let isDown = true;
    mocks.mutation.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "credits:recordRunUsage" && isDown) {
        isDown = false;
        throw new Error("Convex down");
      }
      return null;
    });

    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: { ...toolCall("listFiles"), usage: { prompt_tokens: 900, completion_tokens: 100 } } },
      { error: { name: "Error", message: "AI request failed with status 500" } },
    ]);

    expect(outcome.finalType).not.toBe("function-resolved");
    const [lost, flushed, ...more] = usageRecords();
    expect(lost).toMatchObject({ inputTokens: 900, outputTokens: 100, costUsd: 0.01 });
    expect(flushed).toEqual(lost);
    expect(more).toEqual([]);
  });
});


describe("processMessage credit limit", () => {
  beforeEach(() => {
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    const now = Date.now();
    mocks.account.mockReturnValue({ plan: "free", periodStartsAt: Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1),
      periodUsed: 0, dayStartsAt: new Date(now).setUTCHours(0, 0, 0, 0), dayUsed: 57 });
    mocks.mutation.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "credits:claimExecution") {
        const account = mocks.account();
        return { allowed: true, limit: Math.min(20 - account.periodUsed, 60 - account.dayUsed), runModel: { modelId: "x-ai/grok-4.7", label: "Grok" } };
      }
      return null;
    });
    mocks.query.mockImplementation(async (ref) => getFunctionName(ref) === "system:getConversationById"
      ? { title: "Existing chat" } : getFunctionName(ref) === "promoClaims:hasClaimForProjectOwner"
        ? true : QUERIES[getFunctionName(ref)]?.());
  });

  it.each([3, 4])("stops at a %i-credit balance and continues while below it", async (left) => {
    const account = mocks.account();
    mocks.account.mockReturnValue({ ...account, dayUsed: 60 - left });
    const inference = { ...toolCall("listFiles"), usage: { prompt_tokens: 1_000, completion_tokens: 1_000 } }; // $0.02 = 3 credits
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: inference },
      ...(left > 3 ? [{ data: inference }] : []),
      { data: text("Listed files; work remains.") },
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(left > 3 ? 3 : 2);
    expect(JSON.stringify(outcome.inferenceBodies.at(-1))).toContain("ran out of credits");
    const reply = mocks.mutation.mock.calls.find(([ref]) => getFunctionName(ref) === "system:updateMessageContent")?.[1];
    expect(reply.content).toContain("ran out of credits");
    expect(reply.outcome).not.toBe("error");
    expect(reply).toHaveProperty("ending", "credits");
    expect(reply).toHaveProperty("stoppedByLimit", true); // holds what waits in the queue
    expect(claims()).toHaveLength(1); // one durable snapshot, however many replays
  });

  it("keeps the credits note when the reply ends inside an unclosed suggestions block", async () => {
    const account = mocks.account();
    mocks.account.mockReturnValue({ ...account, dayUsed: 57 });
    const inference = { ...toolCall("listFiles"), usage: { prompt_tokens: 1_000, completion_tokens: 1_000 } };
    await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: inference },
      { data: text("Listed files.\n\n<suggestions>\nAdd a footer") },
    ]);
    const reply = mocks.mutation.mock.calls.find(([ref]) => getFunctionName(ref) === "system:updateMessageContent")?.[1];
    expect(reply.content).toContain("Listed files.");
    expect(reply.content).toContain("ran out of credits");
    expect(reply.content).not.toContain("<suggestions>");
    expect(reply.suggestions).toEqual(["Add a footer"]);
  });

  it("keeps the real final answer when its text-only turn crosses the limit", async () => {
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: withUsage("The real final answer.", 2_000, 2_000) }, // 6 credits, balance 3
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(1);
    const reply = mocks.mutation.mock.calls.find(([ref]) => getFunctionName(ref) === "system:updateMessageContent")?.[1];
    expect(reply.content).toContain("The real final answer.");
    expect(reply.outcome).not.toBe("error");
  });

  it.each(["promo", "unenforced"])("leaves %s runs uncapped", async (kind) => {
    if (kind === "promo") mocks.catalog.mockReturnValue({ ...CATALOG, models: CATALOG.models.map((m) => ({ ...m, access: "promo_unlimited" })) });
    else vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: { ...toolCall("listFiles"), usage: { prompt_tokens: 10_000, completion_tokens: 10_000 } } },
      { data: text("Finished normally.") },
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(JSON.stringify(outcome.inferenceBodies.at(-1))).not.toContain("ran out of credits");
    expect(claims()).toHaveLength(kind === "promo" ? 1 : 0);
  });
});

describe("the project's limit for one run", () => {
  const inference = { ...toolCall("listFiles"), usage: { prompt_tokens: 1_000, completion_tokens: 1_000 } }; // $0.02 = 3 credits
  const reply = () => mocks.mutation.mock.calls.find(([ref]) => getFunctionName(ref) === "system:updateMessageContent")?.[1];
  const given = (runCreditLimit: number, ledger: () => number) => mocks.query.mockImplementation(async (ref) => {
    const name = getFunctionName(ref);
    if (name === "system:getProjectById") return { ownerId: "user_1", runCreditLimit };
    if (name === "system:getConversationById") return { title: "Existing chat" };
    if (name === "credits:runCreditsForServer") return ledger();
    return QUERIES[name]?.();
  });

  it("ends the run with a summary and says so, where credits aren't enforced too", async () => {
    given(6, () => 3 * usageRecords().length);
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: inference }, { data: inference }, { data: text("Half of it.") },
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(3);
    expect(JSON.stringify(outcome.inferenceBodies.at(-1))).toContain("limit for one run (credits: 6)");
    expect(reply()).toMatchObject({ ending: "run_limit", stoppedByLimit: true });
    expect(reply().content).toContain("Half of it.\n\nThis run stopped because it reached this project's limit for one run (credits: 6).");
    expect(reply().content).not.toContain("ran out of credits");
    expect(reply()).not.toHaveProperty("outcome");
  });

  it("counts what the helpers used, from the run's ledger", async () => {
    given(50, () => 60);
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: inference }, { data: text("Half of it.") }]);
    expect(outcome.inferenceBodies).toHaveLength(2);
    expect(reply()).toHaveProperty("ending", "run_limit");
  });

  it("holds while the ledger can't be read", async () => {
    given(3, () => { throw new Error("Convex down"); });
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: inference }, { data: text("Half of it.") }]);
    expect(outcome.inferenceBodies).toHaveLength(2);
    expect(reply()).toHaveProperty("ending", "run_limit");
  });

  it("leaves a run below it alone", async () => {
    given(50, () => 3);
    await drive({ modelId: "x-ai/grok-4.7" }, [{ data: inference }, { data: text("All of it.") }]);
    expect(reply()).toMatchObject({ content: "All of it." });
    expect(reply()).not.toHaveProperty("ending");
  });
});

describe("the project's thinking effort", () => {
  it.each(["platform", "enforced"])("goes with every coding call (%s)", async (kind) => {
    if (kind === "enforced") vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    mocks.mutation.mockImplementation(async (ref) => getFunctionName(ref) === "credits:claimExecution"
      ? { allowed: true, limit: 50, runModel: { modelId: "x-ai/grok-4.7", label: "Grok" } } : null);
    mocks.query.mockImplementation(async (ref) => getFunctionName(ref) === "system:getProjectById"
      ? { ownerId: "user_1", thinkingEffort: "deep" } : getFunctionName(ref) === "system:getConversationById"
        ? { title: "Existing chat" } : QUERIES[getFunctionName(ref)]?.());
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: toolCall("listFiles") }, { data: text("Done.") }]);
    expect(outcome.inferenceBodies.map((body) => (body as { reasoning?: unknown }).reasoning)).toEqual([{ effort: "xhigh" }, { effort: "xhigh" }]);
  });

  it("sends nothing without one", async () => {
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: text("Done.") }]);
    expect(outcome.inferenceBodies.at(-1)).not.toHaveProperty("reasoning");
  });
});

describe("execution admission", () => {
  it("refuses the project owner's hold at run start, before inference, with enforcement off", async () => {
    mocks.query.mockImplementation(async (ref) => getFunctionName(ref) === "system:getProjectById"
      ? { ownerId: "real_owner" } : QUERIES[getFunctionName(ref)]?.());
    mocks.entitlement.mockReturnValue({ plan: "pro", platformAllowed: false, reason: "on_hold", creditsLeft: 0, dayLeft: null });
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [], "List files", { ownerId: "event_owner" });
    expect(mocks.entitlement).toHaveBeenCalledWith(expect.objectContaining({ userId: "real_owner" }));
    expect(outcome.data).toMatchObject({ success: false });
    expect(outcome.inferenceBodies).toEqual([]);
    const reply = mocks.mutation.mock.calls.find(([ref]) => getFunctionName(ref) === "system:updateMessageContent")?.[1];
    expect(reply).toMatchObject({ content: refusedRunReply(PLATFORM_UNAVAILABLE_MESSAGE), outcome: "error", ending: "account" });
  });

  it("refuses a newly queued zero-balance run before title, summary, or model inference", async () => {
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    mocks.mutation.mockImplementation(async ref => getFunctionName(ref) === "credits:claimExecution"
      ? { allowed: false, limit: null, reason: "You have 0 credits left." } : null);
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, []);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.data).toMatchObject({ success: false });
    expect(outcome.inferenceBodies).toEqual([]);
    expect(mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === "credits:claimExecution")).toHaveLength(1);
    expect(mocks.mutation.mock.calls.find(([ref]) => getFunctionName(ref) === "system:updateMessageContent")?.[1])
      .toMatchObject({ content: refusedRunReply("You have 0 credits left."), outcome: "error" });
  });

  it("lets an admitted parent finish past zero and replay its final success", async () => {
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    let completed = false;
    mocks.mutation.mockImplementation(async ref => {
      if (getFunctionName(ref) === "credits:claimExecution") {
        if (completed) throw new Error("Admission must be memoized before completion");
        return { allowed: true, limit: null, mode: "swarm", runModel: { modelId: "x-ai/grok-4.7", label: "Grok" } };
      }
      if (getFunctionName(ref) === "system:updateMessageContent") completed = true;
      return null;
    });
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: withUsage("Finished past zero.", 100_000, 100_000) },
    ], "List files", { mode: "swarm" });
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.data).toMatchObject({ success: true });
    expect(completed).toBe(true);
    expect(JSON.stringify(outcome.inferenceBodies)).not.toContain("ran out of credits");
    expect(mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === "credits:claimExecution")).toHaveLength(1);
  });
});

it.each([0, null])("grandfathers an old cached budget (%s) without admitting new queued work", async cached => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  mocks.mutation.mockImplementation(async (ref, args) => getFunctionName(ref) === "credits:claimExecution"
    ? { allowed: args.legacyStarted, limit: null, mode: "swarm", runModel: { modelId: "x-ai/grok-4.7", label: "Grok" } } : null);
  const id = createHash("sha1").update("get-run-credit-limit").digest("hex");
  const conversationStep = createHash("sha1").update("get-conversation").digest("hex");
  const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
    { data: withUsage("Finished.", 100_000, 100_000) },
  ], "List files", { mode: "swarm" }, { initialStepState: { [conversationStep]: { id: conversationStep, data: { title: "Existing chat" } }, [id]: { id, data: cached } } });
  expect(outcome.finalType).toBe("function-resolved");
  expect(outcome.data).toMatchObject({ success: true });
  expect(mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === "credits:claimExecution")).toHaveLength(1);
});
it("keeps an ordinary legacy null budget uncapped at a zero current balance", async () => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  mocks.mutation.mockImplementation(async (ref, args) => getFunctionName(ref) === "credits:claimExecution"
    ? { allowed: args.legacyStarted, limit: 0, runModel: { modelId: "x-ai/grok-4.7", label: "Grok" } } : null);
  const id = createHash("sha1").update("get-run-credit-limit").digest("hex");
  const conversationStep = createHash("sha1").update("get-conversation").digest("hex");
  const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
    { data: { ...toolCall("listFiles"), usage: { prompt_tokens: 100_000, completion_tokens: 100_000 } } },
    { data: text("Finished the ordinary legacy run.") },
  ], "List files", {}, { initialStepState: {
    [conversationStep]: { id: conversationStep, data: { title: "Existing chat" } }, [id]: { id, data: null },
  } });
  expect(outcome.finalType).toBe("function-resolved");
  expect(outcome.data).toMatchObject({ success: true });
  expect(outcome.inferenceBodies).toHaveLength(2);
  expect(JSON.stringify(outcome.inferenceBodies)).not.toContain("ran out of credits");
  const reply = mocks.mutation.mock.calls.find(([ref]) => getFunctionName(ref) === "system:updateMessageContent")?.[1];
  expect(reply.content).toContain("Finished the ordinary legacy run.");
  expect(reply.content).not.toContain("ran out of credits");
});
