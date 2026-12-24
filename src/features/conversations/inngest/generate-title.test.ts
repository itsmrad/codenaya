/** The title's own function, and that the run never waits for it. */

import { getFunctionName } from "convex/server";
import { type MockInstance, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), catalog: vi.fn(), entitlement: vi.fn(), reply: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: {
    query: withEnvPlatform(mocks.query, mocks.catalog),
    mutation: withEntitlement(mocks.mutation, undefined, mocks.entitlement, mocks.reply),
  } };
});
vi.mock("@/features/ai-providers/server/sealed-key", () => ({ openProviderKey: async () => "sk-user-fake" }));
vi.mock("@/features/ai-providers/server/test-connection", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  testConnection: async () => ({ ok: true }),
  isOutOfCredit: async () => false,
}));

import { inngest } from "@/inngest/client";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { TITLE_EVENT, generateTitle } from "./generate-title";
import { type Inference, drive as driveRun, text, toolCall } from "./process-message.driver";

const model = (id: string, usdPerMTok: number, access = "everyone") => ({
  id, name: id, vendor: "x", provider: "openrouter", providerModelId: id, vision: false, tools: "reported",
  pricing: { mode: "blended", usdPerMTok }, access, hidden: false,
});
const withUsage = (body: object): Inference => ({ data: { ...body, usage: { prompt_tokens: 900, completion_tokens: 100 } } });
const TITLE = withUsage(text(" Todo app "));

let title: string;
let send: MockInstance<typeof inngest.send>;
const mutationArgs = (name: string) =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);
const titleRun = (choice: object = { modelId: "big" }, inferences = [TITLE], options = {}) =>
  driveRun(choice as Record<string, unknown>, inferences, undefined, { request: "Build a todo app" }, { fn: generateTitle, eventName: TITLE_EVENT, ...options });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform-fake");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  vi.spyOn(console, "error").mockImplementation(() => {});
  send = vi.spyOn(inngest, "send").mockResolvedValue({ ids: ["e1"] });
  title = DEFAULT_CONVERSATION_TITLE;
  mocks.query.mockImplementation(async (ref) => ({
    "system:getConversationById": { title },
    "system:getProjectById": { ownerId: "user_1" },
    "system:getAiProviderKeyForRun": { _id: "key_1", userId: "user_1", provider: "openai", label: "Work key", status: "active" },
    "promoClaims:hasClaimForProjectOwner": true,
    "system:getRecentMessages": [],
    "system:getProjectMcpConnections": [],
    "system:getProjectFiles": [],
    "system:getProjectSkills": [],
  } as Record<string, unknown>)[getFunctionName(ref)]);
  mocks.mutation.mockResolvedValue(null);
  mocks.catalog.mockReturnValue({
    models: [model("big", 10), model("promo", 10, "promo_unlimited"), model("mini", 1)], defaultModelId: "big", utilityModelId: "mini",
  });
  mocks.reply.mockReturnValue({ status: "processing" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a run in a new chat", () => {
  const TURNS = [withUsage(toolCall("listFiles")), withUsage(text("Done."))];
  const reply = () => mutationArgs("system:updateMessageContent").at(-1);

  it("asks for a title once and makes only its own calls, so no turn can wait for one", async () => {
    const outcome = await driveRun({ modelId: "big" }, TURNS, "Build a todo app");

    expect(outcome.inferenceBodies.map((body) => (body as { model: string }).model)).toEqual(["big", "big"]);
    expect(reply()).toMatchObject({ content: "Done." });
    expect(send.mock.calls).toEqual([[{
      id: "title-m1", name: TITLE_EVENT,
      data: { messageId: "m1", conversationId: "c1", projectId: "p1", model: { modelId: "big" }, request: "Build a todo app" },
    }]]);

    const replay = await driveRun({ modelId: "big" }, [], "Build a todo app", {}, { initialStepState: outcome.stepState });
    expect(replay.data).toEqual(outcome.data);
    expect(send).toHaveBeenCalledOnce();
  });

  it("goes on when the title can't be asked for", async () => {
    send.mockRejectedValue(new Error("Inngest down"));
    expect((await driveRun({ modelId: "big" }, TURNS)).data).toMatchObject({ success: true });
    expect(reply()).toMatchObject({ content: "Done." });
  });

  it("asks for none when its credits are refused, nor in a chat that has a name", async () => {
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    mocks.mutation.mockImplementation(async (ref) =>
      getFunctionName(ref) === "credits:claimExecution" ? { allowed: false, limit: null, reason: "You have 0 credits left." } : null);
    await driveRun({ modelId: "big" }, TURNS);
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
    title = "My chat";
    await driveRun({ modelId: "big" }, TURNS);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("the title's function", () => {
  it("names the chat, and charges the call at the title model's price without closing the run's own call", async () => {
    const outcome = await titleRun();

    expect(outcome.inferenceBodies).toMatchObject([{ model: "mini" }]);
    expect(mutationArgs("credits:recordRunUsage")).toEqual([{
      internalKey: "ik", messageId: "m1", source: "platform", part: "title",
      inputTokens: 900, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0.001,
    }]);
    expect(mutationArgs("system:updateConversationTitle")).toEqual([{ internalKey: "ik", conversationId: "c1", title: "Todo app" }]);
    expect(mocks.reply).toHaveBeenCalledWith(expect.objectContaining({ call: undefined }));

    // A replay repeats nothing.
    mocks.mutation.mockClear();
    const replay = await titleRun(undefined, [], { initialStepState: outcome.stepState });
    expect(replay.inferenceBodies).toEqual([]);
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("uses the user's own key when the run does, and never stores it", async () => {
    const outcome = await titleRun({ keyId: "key_1", modelId: "gpt-6.1-sol" });
    expect(outcome.inferenceUrls).toEqual(["https://api.openai.com/v1/chat/completions"]);
    expect(mutationArgs("credits:recordRunUsage")).toMatchObject([{ source: "byok", costUsd: 0 }]);
    expect(JSON.stringify(outcome.stepState)).not.toContain("sk-user-fake");
  });

  it("is a promo run's when the run is", async () => {
    await titleRun({ modelId: "promo" });
    expect(mutationArgs("credits:recordRunUsage")).toMatchObject([{ source: "promo" }]);
  });

  it("makes no call once the chat has a name", async () => {
    title = "My chat";
    expect((await titleRun()).inferenceBodies).toEqual([]);
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it.each([
    ["the account is on hold", () => mocks.entitlement.mockReturnValue({ plan: "pro", platformAllowed: false, reason: "on_hold", creditsLeft: 0, dayLeft: null })],
    ["the reply was stopped", () => mocks.reply.mockReturnValue({ status: "cancelled" })],
  ])("makes no call when %s", async (_, change) => {
    change();
    const outcome = await titleRun();
    expect(outcome).toMatchObject({ finalType: "function-resolved", inferenceBodies: [] });
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("leaves the default title and charges nothing when the call fails", async () => {
    const outcome = await titleRun(undefined, [{ error: { name: "Error", message: "AI request failed with status 500" } }]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("logs that the platform's key was refused", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await titleRun(undefined, [{ error: { name: "AIGatewayError", message: "Error making AI request: unsuccessful status code: 403" } }]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("the platform's own key with HTTP 403"));
  });

  it("is still made when the reply is already done", async () => {
    mocks.reply.mockReturnValue({ status: "completed" });
    expect((await titleRun()).inferenceBodies).toHaveLength(1);
    expect(mutationArgs("system:updateConversationTitle")).toMatchObject([{ title: "Todo app" }]);
  });

  it("is tried again when its model can't be read, and an answered call is charged once", async () => {
    // Each request reads the catalog again: this one fails right after the model answered.
    let isAnswered = false;
    const readCatalog = mocks.catalog.getMockImplementation()!;
    mocks.catalog.mockImplementation(() => {
      if (isAnswered) throw new Error("Convex down");
      return readCatalog();
    });
    mocks.reply.mockImplementation(() => { isAnswered = true; return { status: "processing" }; });
    const failed = await titleRun();
    expect(failed).toMatchObject({ finalType: "function-rejected", retriable: true });
    expect(failed.inferenceBodies).toHaveLength(1);
    expect(mutationArgs("credits:recordRunUsage")).toEqual([]);

    isAnswered = false;
    const retried = await titleRun(undefined, [], { initialStepState: failed.stepState, attempt: 1 });
    expect(retried).toMatchObject({ finalType: "function-resolved", inferenceBodies: [] });
    expect(mutationArgs("credits:recordRunUsage")).toHaveLength(1);
    expect(mutationArgs("system:updateConversationTitle")).toMatchObject([{ title: "Todo app" }]);
  });

  it("is tried again when access can't be read", async () => {
    mocks.entitlement.mockImplementation(() => { throw new Error("Policy unavailable"); });
    expect(await titleRun()).toMatchObject({ finalType: "function-rejected", retriable: true, inferenceBodies: [] });
  });

  it("is not stopped with the run, so a call that was made is charged", () => {
    expect((generateTitle as unknown as { opts: { cancelOn?: unknown } }).opts.cancelOn).toBeUndefined();
  });
});
