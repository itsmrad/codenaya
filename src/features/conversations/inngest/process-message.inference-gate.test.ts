/**
 * Account changes during a real `processMessage` run: the plan's models are
 * checked once at run start, access right before each new inference, and an
 * inference that already ran always has its usage recorded.
 */

import { createHash } from "node:crypto";

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  catalog: vi.fn(),
  entitlement: vi.fn(),
  reply: vi.fn(),
}));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog), mutation: withEntitlement(mocks.mutation, undefined, mocks.entitlement, mocks.reply) } };
});

import { PLATFORM_UNAVAILABLE_MESSAGE } from "@/features/billing/credits";
import { PROMO_REFUSAL_MESSAGES } from "@/features/promotions/github-promo";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { AGENT_FAILURE_MESSAGE } from "../failed-run-reply";
import { processMessage } from "./process-message";
import { drive, text, toolCall } from "./process-message.driver";

const model = (id: string, access = "everyone") => ({
  id, name: id, vendor: "x", provider: "openrouter", providerModelId: id, vision: false, tools: "reported",
  pricing: { mode: "blended", usdPerMTok: 10 }, access, hidden: false,
});
const CATALOG = { models: [model("small"), model("big"), model("promo", "promo_unlimited")], defaultModelId: "small", utilityModelId: "small" };

const view = (plan: "free" | "pro") => ({ plan, platformAllowed: true, reason: null, creditsLeft: 20, dayLeft: null });
const HOLD = { plan: "pro", platformAllowed: false, reason: "on_hold", creditsLeft: 0, dayLeft: null };

const withUsage = (body: object) => ({ data: { ...body, usage: { prompt_tokens: 1_000, completion_tokens: 1_000 } } });
const TURNS = [withUsage(toolCall("listFiles")), withUsage(text("Listed the files."))];

/** What Convex answers besides the entitlement; a test changes it mid-run. */
let state: { title: string; project: Record<string, unknown>; claimed: boolean };

const mutationArgs = (name: string) =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);
const reply = () => mutationArgs("system:updateMessageContent").at(-1);
const modelsUsed = (bodies: unknown[]) => (bodies as Array<{ model: string }>).map((body) => body.model);
/** Runs `change` right after run start read the account. */
const afterRunStart = (change: () => void, first = view("pro")) =>
  mocks.entitlement.mockImplementationOnce(() => {
    queueMicrotask(change);
    return first;
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.stubEnv("CODENAYA_BILLING_ENABLED", "true");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  state = { title: "Existing chat", project: { ownerId: "user_1" }, claimed: true };
  mocks.query.mockImplementation(async (ref) => ({
    "system:getConversationById": { title: state.title },
    "system:getProjectById": state.project,
    "promoClaims:hasClaimForProjectOwner": state.claimed,
    "system:getRecentMessages": [],
    "system:getProjectMcpConnections": [],
    "system:getProjectFiles": [],
    "system:getProjectSkills": [],
  } as Record<string, unknown>)[getFunctionName(ref)]);
  mocks.mutation.mockResolvedValue(null);
  mocks.catalog.mockReturnValue(CATALOG);
  mocks.entitlement.mockReturnValue(view("pro"));
  mocks.reply.mockReturnValue({ status: "processing" });
});

describe("access before each new inference", () => {
  it("stops at a hold between calls, and records the usage of the call that ran", async () => {
    // Run start and the first call are allowed.
    mocks.entitlement.mockReturnValueOnce(view("pro")).mockReturnValueOnce(view("pro")).mockReturnValue(HOLD);
    const outcome = await drive({ modelId: "big" }, TURNS);

    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.data).toMatchObject({ success: false });
    expect(outcome.inferenceBodies).toHaveLength(1);
    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({ inputTokens: 1_000, outputTokens: 1_000 });
    expect(reply()).toMatchObject({ content: PLATFORM_UNAVAILABLE_MESSAGE, outcome: "error" });
  });

  it("finishes and meters a run whose last call was made before the hold", async () => {
    mocks.entitlement.mockReturnValueOnce(view("pro")).mockReturnValueOnce(view("pro")).mockReturnValue(HOLD);
    const outcome = await drive({ modelId: "big" }, [withUsage(text("The answer."))]);

    expect(outcome.data).toMatchObject({ success: true });
    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({ inputTokens: 1_000, outputTokens: 1_000 });
    expect(reply()).toMatchObject({ content: "The answer." });
  });

  it("replays a finished run under a hold without asking again", async () => {
    const finished = await drive({ modelId: "big" }, TURNS);
    expect(finished.data).toMatchObject({ success: true });
    mocks.entitlement.mockClear().mockReturnValue(HOLD);

    const replay = await drive({ modelId: "big" }, [], undefined, {}, { initialStepState: finished.stepState });
    expect(replay.finalType).toBe("function-resolved");
    expect(replay.data).toEqual(finished.data);
    expect(replay.inferenceBodies).toEqual([]);
    expect(mocks.entitlement).not.toHaveBeenCalled();
  });

  it("refuses the title and the coding call alike", async () => {
    state.title = DEFAULT_CONVERSATION_TITLE;
    mocks.entitlement.mockReturnValueOnce(view("pro")).mockReturnValue(HOLD);
    const outcome = await drive({ modelId: "big" }, TURNS);

    expect(outcome.data).toMatchObject({ success: false });
    expect(outcome.inferenceBodies).toEqual([]);
    expect(mutationArgs("system:updateConversationTitle")).toEqual([]);
    expect(reply()).toMatchObject({ content: PLATFORM_UNAVAILABLE_MESSAGE, outcome: "error" });
  });

  it.each([
    ["the account is deleted", "big", PLATFORM_UNAVAILABLE_MESSAGE, () => {
      mocks.entitlement.mockReturnValue({ ...HOLD, reason: "deleted" });
    }],
    ["the project is being deleted", "big", "Project not found", () => { state.project = { ownerId: "user_1", deletingAt: 1 }; }],
    ["the promo claim is gone", "promo", PROMO_REFUSAL_MESSAGES.not_claimed, () => { state.claimed = false; }],
  ])("stops an admitted run when %s", async (_, modelId, content, change) => {
    // Changed once the first call's usage is in.
    mocks.mutation.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "credits:recordRunUsage") change();
      return null;
    });
    const outcome = await drive({ modelId }, TURNS);

    expect(outcome.data).toMatchObject({ success: false });
    expect(outcome.inferenceBodies).toHaveLength(1);
    expect(reply()).toMatchObject({ content, outcome: "error" });
  });
});

describe("what a call costs if the user stops it", () => {
  type Started = { call?: { source: string; inputTokens: number; cacheReadTokens: number; inputUsd: number; before: { costUsd: number } } };
  const started = () => mocks.reply.mock.calls.map(([args]) => args as Started);

  it("is stored before each coding call, and closed by its usage but not by the title's", async () => {
    state.title = DEFAULT_CONVERSATION_TITLE;
    await drive({ modelId: "big" }, [withUsage(text("Title")), ...TURNS]);

    // A replay asks again for an inference that is still running, so the title can show up more than once.
    const calls = started().map(({ call }) => call);
    expect(calls).toContain(undefined);
    const coding = calls.filter((call) => call !== undefined);
    expect(coding.length).toBeGreaterThan(0);
    for (const call of coding) {
      expect(call.source).toBe("platform");
      expect(call.inputTokens).toBeGreaterThan(1_000);
      expect(call.inputUsd).toBeCloseTo((call.inputTokens * 10) / 1e6, 10);
    }
    // The totals before each call: nothing, then the first call's and the title's $0.02 each.
    expect(coding[0].before.costUsd).toBeLessThan(0.03);
    expect(coding.at(-1)!.before.costUsd).toBeCloseTo(0.04, 10);
    const ends = mutationArgs("credits:recordRunUsage").map(({ endsCall }) => endsCall);
    expect(ends.filter((ended) => !ended)).toHaveLength(1);
    expect(ends.at(-1)).toBe(true);
  });

  it("still counts the cached prompt after an answer that reports no usage", async () => {
    mocks.catalog.mockReturnValue({ ...CATALOG, models: [...CATALOG.models, model("anthropic/claude-x")] });
    await drive({ modelId: "anthropic/claude-x" }, [{ data: toolCall("listFiles") }, TURNS[1]]);
    const cached = started().map(({ call }) => call!.cacheReadTokens);
    expect(cached.length).toBeGreaterThan(1);
    for (const tokens of cached) expect(tokens).toBeGreaterThan(1_000);
  });
});

describe("a reply that already ended", () => {
  /** Ends the reply once the first call's usage is in. */
  const endsAfterFirstCall = (reply: unknown) =>
    mocks.mutation.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "credits:recordRunUsage") mocks.reply.mockReturnValue(reply);
      return null;
    });

  it.each([
    ["stopped", { status: "cancelled" }],
    ["swept or failed", { status: "completed" }],
    ["deleted", null],
  ])("makes no more calls, keeps the usage and leaves a %s reply alone", async (_, ended) => {
    endsAfterFirstCall(ended);
    const outcome = await drive({ modelId: "big" }, TURNS);

    // Resolved, so Inngest neither retries nor runs onFailure.
    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: false } });
    expect(outcome.inferenceBodies).toHaveLength(1);
    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({ inputTokens: 1_000, outputTokens: 1_000 });
    expect(mutationArgs("system:updateMessageContent")).toEqual([]);
  });

  it("starts neither the title nor the coding call", async () => {
    state.title = DEFAULT_CONVERSATION_TITLE;
    mocks.reply.mockReturnValue({ status: "cancelled" });
    const outcome = await drive({ modelId: "big" }, TURNS);

    expect(outcome.data).toMatchObject({ success: false });
    expect(outcome.inferenceBodies).toEqual([]);
    expect(mutationArgs("system:updateMessageContent")).toEqual([]);
  });

  it("replays a finished run without reading the reply", async () => {
    const finished = await drive({ modelId: "big" }, TURNS);
    mocks.reply.mockClear().mockReturnValue({ status: "completed" });

    const replay = await drive({ modelId: "big" }, [], undefined, {}, { initialStepState: finished.stepState });
    expect(replay.data).toEqual(finished.data);
    expect(mocks.reply).not.toHaveBeenCalled();
  });
});

describe("access that can't be read", () => {
  const unreadable = () => mocks.entitlement.mockImplementation(() => { throw new Error("Policy unavailable"); });
  /** The first call runs, then reads fail once its usage is in. */
  const failsAfterFirstCall = async () => {
    let down = false;
    mocks.mutation.mockImplementation(async (ref) => {
      if (!down && getFunctionName(ref) === "credits:recordRunUsage") {
        down = true;
        unreadable();
      }
      return null;
    });
    return drive({ modelId: "big" }, TURNS);
  };

  it("leaves the message open for a retry, which finishes the run and closes it once", async () => {
    const failed = await failsAfterFirstCall();
    expect(failed).toMatchObject({ finalType: "function-rejected", retriable: true });
    expect(failed.inferenceBodies).toHaveLength(1);
    expect(mutationArgs("system:updateMessageContent")).toEqual([]);

    mocks.entitlement.mockReset().mockReturnValue(view("pro"));
    const retried = await drive({ modelId: "big" }, TURNS.slice(1), undefined, {}, { initialStepState: failed.stepState, attempt: 1 });
    expect(retried.data).toMatchObject({ success: true });
    expect(retried.inferenceBodies).toHaveLength(1);
    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({ inputTokens: 2_000, outputTokens: 2_000 });
    expect(mutationArgs("system:updateMessageContent")).toEqual([expect.objectContaining({ content: "Listed the files." })]);
  });

  it("sends nothing while reads keep failing, and ends through onFailure", async () => {
    let last = await failsAfterFirstCall();
    for (const attempt of [1, 2, 3]) {
      last = await drive({ modelId: "big" }, TURNS.slice(1), undefined, {}, { initialStepState: last.stepState, attempt });
      expect(last).toMatchObject({ finalType: "function-rejected", retriable: attempt < 3, inferenceBodies: [] });
    }
    expect(mutationArgs("system:updateMessageContent")).toEqual([]);

    const { onFailure } = (processMessage as unknown as { opts: { onFailure: (ctx: unknown) => Promise<void> } }).opts;
    await onFailure({ event: { data: { event: { data: { messageId: "m1" } } } }, step: { run: (_id: string, fn: () => unknown) => fn() } });
    expect(mutationArgs("system:updateMessageContent")).toEqual([expect.objectContaining({ content: AGENT_FAILURE_MESSAGE, outcome: "error" })]);
  }, 15_000); // Four tries, each waiting out its own read retries.
});

describe("the plan's models, once at run start", () => {
  it("refuses a model outside the plan before any inference", async () => {
    mocks.entitlement.mockReturnValue(view("free"));
    const outcome = await drive({ modelId: "big" }, TURNS);

    expect(outcome.data).toMatchObject({ success: false });
    expect(outcome.inferenceBodies).toEqual([]);
    expect(mocks.entitlement).toHaveBeenCalledOnce();
    expect(reply()).toMatchObject({ content: expect.stringContaining("isn't available on your plan"), outcome: "error" });
  });

  it("keeps an admitted run on its model when Pro lapses", async () => {
    afterRunStart(() => mocks.entitlement.mockReturnValue(view("free")));
    const outcome = await drive({ modelId: "big" }, TURNS);

    expect(outcome.data).toMatchObject({ success: true });
    expect(modelsUsed(outcome.inferenceBodies)).toEqual(["big", "big"]);
  });

  it("keeps an admitted Free run on its model when the default changes", async () => {
    mocks.entitlement.mockReturnValue(view("free"));
    afterRunStart(() => mocks.catalog.mockReturnValue({ ...CATALOG, defaultModelId: "big" }), view("free"));
    const outcome = await drive({ modelId: "small" }, TURNS);

    expect(outcome.data).toMatchObject({ success: true });
    expect(modelsUsed(outcome.inferenceBodies)).toEqual(["small", "small"]);
  });

  it("reads a run whose saved start step predates the check as admitted", async () => {
    mocks.entitlement.mockReturnValue(view("free"));
    const id = (name: string) => createHash("sha1").update(name).digest("hex");
    const saved = (name: string, data: unknown) => ({ [id(name)]: { id: id(name), data } });
    const outcome = await drive({ modelId: "big" }, TURNS, undefined, {}, { initialStepState: {
      ...saved("get-conversation", { title: "Existing chat" }),
      ...saved("get-run-credit-limit", { version: 1, admission: null }),
    } });

    expect(outcome.data).toMatchObject({ success: true });
    expect(modelsUsed(outcome.inferenceBodies)).toEqual(["big", "big"]);
  });
});
