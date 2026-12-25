/**
 * The main agent's turns through the model relay (ADR 0019) in a real `processMessage` run.
 * Convex and the provider are fakes, and so is every key.
 */

import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), catalog: vi.fn(), reply: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog), mutation: withEntitlement(mocks.mutation, undefined, undefined, mocks.reply) } };
});
vi.mock("@/features/ai-providers/server/sealed-key", () => ({ openProviderKey: async () => "sk-user-fake" }));
vi.mock("@/features/ai-providers/server/test-connection", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  testConnection: async () => ({ ok: true }),
  isOutOfCredit: async () => false,
}));

import { MAX_REQUEST_BYTES, RELAY_CLAIM_HEADER, RELAY_FAILED, readRelayClaim } from "@/features/ai-providers/server/relay-claim";
import { AGENT_FAILURE_MESSAGE, AI_NOT_CONFIGURED_MESSAGE } from "../failed-run-reply";
import { processMessage } from "./process-message";
import { type Inference, drive, text, toolCall } from "./process-message.driver";

const SITE = "https://happy-otter-123.eu-west-1.convex.site";
const RELAY = `${SITE}/model-relay`;
const DIRECT = "https://openrouter.ai/api/v1/chat/completions";
const PLATFORM_KEY = "sk-or-platform-fake";

const model = (id: string, access = "everyone", provider = "openrouter") => ({
  id, name: id, vendor: "x", provider, providerModelId: id, vision: false, tools: "reported",
  pricing: { mode: "blended", usdPerMTok: 10 }, access, hidden: false,
});
const withUsage = (body: object): Inference => ({ data: { ...body, usage: { prompt_tokens: 1_000, completion_tokens: 500 } } });
const TURNS = [withUsage(toolCall("listFiles")), withUsage(text("Listed the files."))];
const FAILED: Inference = { data: { type: "error", error: { type: "relay_error", message: `${RELAY_FAILED}: 400` } } };

let title: string;
let room: () => boolean;
const count = (mock: typeof mocks.query, name: string) => mock.mock.calls.filter(([ref]) => getFunctionName(ref) === name).length;
const mutationArgs = (name: string) =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);
const claims = (headers: Array<Record<string, string>>) =>
  Promise.all(headers.map((given) => readRelayClaim(given[RELAY_CLAIM_HEADER] ?? null, "ik")));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", PLATFORM_KEY);
  vi.stubEnv("ANTHROPIC_API_KEY", PLATFORM_KEY);
  vi.stubEnv("CHAT_STREAMING", "true");
  vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", SITE);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  title = "Existing chat";
  room = () => true;
  mocks.query.mockImplementation(async (ref) => {
    const name = getFunctionName(ref);
    if (name === "modelRelay:room") return room();
    return ({
      "system:getConversationById": { title },
      "system:getProjectById": { ownerId: "user_1" },
      "system:getAiProviderKeyForRun": { _id: "key_1", userId: "user_1", provider: "openai", label: "Work key", status: "active" },
      "promoClaims:hasClaimForProjectOwner": true,
      "system:getRecentMessages": [],
      "system:getProjectMcpConnections": [],
      // An app of its own, so nothing is read before the first turn.
      "system:getProjectFiles": [{ _id: "f1", name: "index.ts", type: "file" }],
      "system:getProjectSkills": [],
    } as Record<string, unknown>)[name];
  });
  mocks.mutation.mockResolvedValue(null);
  mocks.catalog.mockReturnValue({
    models: [model("big"), model("promo", "promo_unlimited"), model("claude", "everyone", "anthropic"), model("mini")],
    defaultModelId: "big", utilityModelId: "mini",
  });
  mocks.reply.mockReturnValue({ status: "processing" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("which calls go through the relay", () => {
  it("every turn of the main agent, with a claim for that turn, and nothing secret stored or logged", async () => {
    const outcome = await drive({ modelId: "big" }, TURNS);
    expect(outcome.data).toMatchObject({ success: true });
    expect(outcome.inferenceUrls).toEqual([RELAY, RELAY]);
    const claim = { messageId: "m1", attempt: 0, provider: "openrouter", format: "openai-chat" };
    expect(await claims(outcome.inferenceHeaders)).toEqual([{ ...claim, turn: 0 }, { ...claim, turn: 1 }]);
    // The turn its steps are recorded under.
    expect(mutationArgs("system:upsertMessageSteps").flatMap(({ endedTurn }) => endedTurn ?? [])).toEqual([0]);
    expect(count(mocks.query, "modelRelay:room")).toBe(2);
    expect(mutationArgs("liveText:clear")).toEqual([]);

    const kept = JSON.stringify([
      outcome.stepState, ...(["log", "info", "warn", "error"] as const).map((level) => vi.mocked(console[level]).mock.calls),
    ]);
    for (const headers of outcome.inferenceHeaders) expect(kept).not.toContain(headers[RELAY_CLAIM_HEADER]);
    expect(kept).not.toContain(PLATFORM_KEY);
  });

  it("the native format too, with the provider's own headers", async () => {
    const outcome = await drive({ modelId: "claude" }, [
      { data: { type: "message", role: "assistant", content: [{ type: "text", text: "Hi." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } },
    ]);
    expect(outcome.data).toMatchObject({ success: true });
    expect(outcome.inferenceUrls).toEqual([RELAY]);
    expect(outcome.inferenceHeaders[0]).toMatchObject({ "anthropic-version": "2023-06-01" });
    expect(await claims(outcome.inferenceHeaders)).toMatchObject([{ provider: "anthropic", format: "anthropic" }]);
  });

  it("a promo run's: it uses the platform's key", async () => {
    expect((await drive({ modelId: "promo" }, TURNS)).inferenceUrls).toEqual([RELAY, RELAY]);
  });

  it("not a run's on the user's key", async () => {
    const outcome = await drive({ keyId: "key_1", modelId: "gpt-6.1-sol" }, TURNS);
    expect(outcome.data).toMatchObject({ success: true });
    expect(outcome.inferenceUrls).toEqual(Array(2).fill("https://api.openai.com/v1/chat/completions"));
    expect(JSON.stringify(outcome.inferenceHeaders)).not.toContain(RELAY_CLAIM_HEADER);
    expect(count(mocks.query, "modelRelay:room")).toBe(0);
  });

  it.each([
    { name: "the switch is unset", env: { CHAT_STREAMING: undefined } },
    { name: "the switch is on by another word", env: { CHAT_STREAMING: "1" } },
    { name: "the relay's URL is missing", env: { NEXT_PUBLIC_CONVEX_SITE_URL: undefined } },
    { name: "the relay's URL is broken", env: { NEXT_PUBLIC_CONVEX_SITE_URL: "happy-otter-123" } },
  ])("none while $name: same requests, steps and charges, on a retry too", async ({ env }) => {
    const relayed = await drive({ modelId: "big" }, TURNS);
    const charged = mutationArgs("credits:recordRunUsage");
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    mocks.query.mockClear();
    for (const attempt of [0, 2]) {
      mocks.mutation.mockClear();
      const outcome = await drive({ modelId: "big" }, TURNS, undefined, {}, { attempt });
      expect(outcome.inferenceUrls).toEqual([DIRECT, DIRECT]);
      expect(outcome.inferenceHeaders).toEqual([{}, {}]);
      expect(outcome.inferenceBodies).toEqual(relayed.inferenceBodies);
      expect(Object.keys(outcome.stepState)).toEqual(Object.keys(relayed.stepState));
      expect(mutationArgs("credits:recordRunUsage")).toEqual(charged);
      expect(mutationArgs("liveText:clear")).toEqual([]);
    }
    expect(charged.at(-1)).toMatchObject({ inputTokens: 2_000, outputTokens: 1_000, costUsd: 0.03 });
    expect(count(mocks.query, "modelRelay:room")).toBe(0);
  });
});

it("a relayed call is priced for a Stop like a direct one", async () => {
  const priced = async () => {
    mocks.reply.mockClear();
    const { inferenceUrls } = await drive({ modelId: "big" }, TURNS);
    return { inferenceUrls, calls: mocks.reply.mock.calls.map(([args]) => args.call) };
  };
  const relayed = await priced();
  room = () => false;
  const direct = await priced();
  expect([relayed.inferenceUrls, direct.inferenceUrls]).toEqual([[RELAY, RELAY], [DIRECT, DIRECT]]);
  expect(relayed.calls).toEqual(direct.calls);
  expect(relayed.calls).toMatchObject([
    { source: "platform", inputTokens: expect.any(Number), before: { costUsd: 0 } },
    { source: "platform", inputTokens: expect.any(Number), before: { costUsd: 0.015 } },
  ]);
});

describe("a turn's tries", () => {
  it("use the relay on the first two, then the provider; each retry clears the text of the try before it", async () => {
    // The first turn is over; the second one is tried four times.
    const before = await drive({ modelId: "big" }, TURNS, undefined, {}, {
      cancelWhen: () => count(mocks.mutation, "system:upsertMessageSteps") >= 3,
    });
    expect(before.inferenceUrls).toEqual([RELAY]);

    const tokens: string[] = [];
    for (const attempt of [0, 1, 2, 3]) {
      mocks.mutation.mockClear();
      const order: string[] = [];
      mocks.mutation.mockImplementation(async (ref) => void order.push(getFunctionName(ref)));
      vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000 + attempt);
      const outcome = await drive({ modelId: "big" }, TURNS.slice(1), undefined, {}, { initialStepState: before.stepState, attempt });
      const relayed = attempt < 2;
      expect(outcome.data).toMatchObject({ success: true });
      expect(outcome.inferenceUrls).toEqual([relayed ? RELAY : DIRECT]);
      expect(await claims(outcome.inferenceHeaders)).toEqual([relayed ? expect.objectContaining({ turn: 1, attempt }) : null]);
      expect(mutationArgs("liveText:clear")).toEqual(attempt === 0 ? [] : [{ internalKey: "ik", messageId: "m1", turn: 1, attempt }]);
      if (relayed) tokens.push(outcome.inferenceHeaders[0][RELAY_CLAIM_HEADER]);
    }
    // Signed again for each try.
    expect(new Set(tokens).size).toBe(2);
  });

  it("change nothing about a turn that is over: Inngest kept its reply, so nothing is asked, signed or cleared", async () => {
    const finished = await drive({ modelId: "big" }, TURNS);
    room = () => false;
    for (const attempt of [0, 1, 3]) {
      mocks.query.mockClear();
      mocks.mutation.mockClear();
      const replay = await drive({ modelId: "big" }, [], undefined, {}, { initialStepState: finished.stepState, attempt });
      expect(replay.data).toEqual(finished.data);
      expect(replay.inferenceUrls).toEqual([]);
      expect(count(mocks.query, "modelRelay:room")).toBe(0);
      expect(mocks.mutation).not.toHaveBeenCalled();
    }
  });

  it.each([
    { name: "a full relay", answer: () => false },
    { name: "a question that fails", answer: () => { throw new Error('Bad arguments: {internalKey: "ik"}'); } },
  ])("go to the provider at once for $name", async ({ answer }) => {
    room = answer;
    const first = await drive({ modelId: "big" }, TURNS);
    expect(first.inferenceUrls).toEqual([DIRECT, DIRECT]);
    expect(first.inferenceHeaders).toEqual([{}, {}]);
    expect(mutationArgs("liveText:clear")).toEqual([]);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("internalKey");

    // The try before may have used the relay.
    await drive({ modelId: "big" }, [withUsage(text("Hi."))], undefined, {}, { attempt: 1 });
    expect(mutationArgs("liveText:clear")).toEqual([{ internalKey: "ik", messageId: "m1", turn: 0, attempt: 1 }]);
  });

  it("go to the provider for a request the relay refuses for its size", async () => {
    const outcome = await drive({ modelId: "big" }, [withUsage(text("Hi."))], "é".repeat(MAX_REQUEST_BYTES / 2));
    expect(outcome.inferenceUrls).toEqual([DIRECT]);
    expect(count(mocks.query, "modelRelay:room")).toBe(0);
  });

  it.each([{ attempt: 1, url: RELAY }, { attempt: 2, url: DIRECT }])("go on when the text can't be cleared (try $attempt)", async ({ attempt, url }) => {
    mocks.mutation.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "liveText:clear") throw new Error("Convex down");
      return null;
    });
    const outcome = await drive({ modelId: "big" }, TURNS, undefined, {}, { attempt });
    expect(outcome.data).toMatchObject({ success: true });
    expect(outcome.inferenceUrls).toEqual([url, url]);
  });
});

describe("endings", () => {
  it("a reply the relay gave up on fails the run at once, with today's message", async () => {
    const outcome = await drive({ modelId: "big" }, [TURNS[0], FAILED]);
    expect(outcome).toMatchObject({ finalType: "function-rejected", retriable: false });
    expect(outcome.inferenceUrls).toHaveLength(2);
    // The turn before it is still charged.
    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({ inputTokens: 1_000, outputTokens: 500 });
    expect(mutationArgs("system:updateAiProviderKeyStatus")).toEqual([]);
    expect(mutationArgs("system:updateMessageContent")).toEqual([]);

    const { onFailure } = (processMessage as unknown as { opts: { onFailure: (ctx: unknown) => Promise<void> } }).opts;
    await onFailure({ event: { data: { event: { data: { messageId: "m1" } } } }, step: { run: (_id: string, fn: () => unknown) => fn() } });
    expect(mutationArgs("system:updateMessageContent")).toEqual([expect.objectContaining({ content: AGENT_FAILURE_MESSAGE, outcome: "error" })]);
  });

  it("a reply lost to a refused platform key says that Codenaya's AI is unavailable", async () => {
    const refused = { data: { type: "error", error: { type: "relay_error", message: `${RELAY_FAILED}: 403` } } };
    const outcome = await drive({ modelId: "big" }, [TURNS[0], refused]);
    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: false } });
    expect(mutationArgs("system:updateMessageContent")).toEqual([
      expect.objectContaining({ content: AI_NOT_CONFIGURED_MESSAGE, outcome: "error", ending: "key" }),
    ]);
  });

  it.each([0, 2])("after a Stop no call is made, asked for or cleared for (try %i)", async (attempt) => {
    mocks.reply.mockReturnValue({ status: "cancelled" });
    const outcome = await drive({ modelId: "big" }, TURNS, undefined, {}, { attempt });
    expect(outcome.data).toMatchObject({ success: false });
    expect(outcome.inferenceUrls).toEqual([]);
    expect(count(mocks.query, "modelRelay:room")).toBe(0);
    expect(mutationArgs("liveText:clear")).toEqual([]);
  });
});
