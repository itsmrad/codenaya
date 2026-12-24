/**
 * A model that sends back nothing, in a real `processMessage` run: after two
 * such replies in a row the run ends as an error, instead of asking until its
 * step limit and then calling itself done.
 */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  openProviderKey: vi.fn(),
  testConnection: vi.fn(),
}));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement, PRICED_CATALOG } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, () => PRICED_CATALOG), mutation: withEntitlement(mocks.mutation) } };
});
vi.mock("@/features/ai-providers/server/sealed-key", () => ({
  openProviderKey: mocks.openProviderKey,
}));
vi.mock("@/features/ai-providers/server/test-connection", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  testConnection: mocks.testConnection,
}));

import { BOT_ADMISSION } from "@/features/ai-providers/server/active-platform.mock";

import { NO_ANSWER_MESSAGE, isFailedRunReply } from "../failed-run-reply";
import { MAX_EMPTY_REPLIES } from "./lib/empty-reply";
import { drive, text, toolCall } from "./process-message.driver";

const POLICY = {
  name: "Tidy", instructions: "Tidy up the code", toolNames: ["listFiles", "readFiles"], skillKeys: [], connectionIds: [],
  reservedCredits: 5,
};
let conversation: Record<string, unknown>;

const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => conversation,
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => [],
  "files:getBuildFiles": () => [],
  "system:getProjectSkills": () => [],
  "botPolicy:getForRun": () => ({ allowed: true, policy: POLICY }),
  "system:getAiProviderKeyForRun": () => ({
    _id: "key_1", userId: "user_1", provider: "anthropic", label: "Work key", status: "active",
  }),
};

const MODEL = { modelId: "x-ai/grok-4.7" };
const OWN_KEY = { keyId: "key_1", modelId: "claude-sonnet-5-5" };
const USAGE = { prompt_tokens: 1_000, completion_tokens: 10 };
const openAi = (message: object, finish_reason = "stop") => ({
  data: { choices: [{ message: { role: "assistant", ...message }, finish_reason }], usage: USAGE },
});
const claude = (content: object[], stop_reason: string) => ({ data: { role: "assistant", content, stop_reason } });

const EMPTY = openAi({ content: null });
const write = { data: toolCall("writeFiles", { files: [{ path: "src/a.ts", content: "export const a = 1;" }] }) };

const mutationArgs = (name: string) =>
  mocks.mutation.mock.calls
    .filter(([ref]) => getFunctionName(ref) === name)
    .map(([, args]) => args as Record<string, unknown>);
const ending = () => mutationArgs("system:updateMessageContent");
const codingRequests = (bodies: unknown[]) => (bodies as { tools?: unknown[] }[]).filter((body) => body.tools);

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.stubEnv("E2B_API_KEY", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  conversation = { title: "Existing chat" };
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockImplementation(async (ref) => {
    if (getFunctionName(ref) === "botRuns:admitModelCall") return true;
    if (getFunctionName(ref) === "credits:claimExecution") return BOT_ADMISSION;
    return null;
  });
  mocks.openProviderKey.mockResolvedValue("sk-ant-user");
  mocks.testConnection.mockResolvedValue({ ok: true });
});

describe("processMessage when the model sends back nothing", () => {
  // The last reply would be repeated for as long as the run asks.
  it.each([
    ["an empty reply", MODEL, EMPTY],
    ["a refusal", MODEL, openAi({ content: null, refusal: "I can't help with that." })],
    ["blank text", MODEL, openAi({ content: " \n" })],
    ["a reply cut off before any text", MODEL, openAi({ content: "" }, "length")],
    ["an empty text block (Anthropic)", OWN_KEY, claude([{ type: "text", text: "" }], "end_turn")],
    ["a refusal (Anthropic)", OWN_KEY, claude([], "refusal")],
    ["a reply cut off before any text (Anthropic)", OWN_KEY, claude([], "max_tokens")],
  ])("ends the run as an error after two in a row: %s", async (_, model, reply) => {
    const outcome = await drive(model, [reply]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(codingRequests(outcome.inferenceBodies)).toHaveLength(MAX_EMPTY_REPLIES);
    expect(ending()).toEqual([{ internalKey: "ik", messageId: "m1", content: NO_ANSWER_MESSAGE, outcome: "error", ending: "error" }]);
    expect(isFailedRunReply(NO_ANSWER_MESSAGE)).toBe(true);
  });

  it("goes on when a good reply follows, and starts counting again", async () => {
    const list = { data: toolCall("listFiles") };
    const outcome = await drive(MODEL, [EMPTY, list, EMPTY, { data: text("Done.") }]);

    expect(codingRequests(outcome.inferenceBodies)).toHaveLength(4);
    expect(ending()).toMatchObject([{ content: "Done." }]);
    expect(ending()[0]).not.toHaveProperty("outcome");
    expect(ending()[0]).not.toHaveProperty("ending");
  });

  it("charges the replies it got and nothing more", async () => {
    await drive(MODEL, [EMPTY]);

    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({
      inputTokens: MAX_EMPTY_REPLIES * USAGE.prompt_tokens, outputTokens: MAX_EMPTY_REPLIES * USAGE.completion_tokens,
    });
  });

  it("starts no paid repair after files it left unchecked, and still pauses what waits", async () => {
    const outcome = await drive(MODEL, [write, EMPTY]);

    expect(outcome.inferenceBodies).toHaveLength(1 + MAX_EMPTY_REPLIES);
    // Without `buildUnchecked`, which would let the waiting messages start.
    expect(ending()).toEqual([{ internalKey: "ik", messageId: "m1", content: NO_ANSWER_MESSAGE, outcome: "error", ending: "error" }]);
  });

  it("counts as a failure of a bot's run", async () => {
    conversation = { title: "Tidy", botId: "bot1" };
    await drive(MODEL, [EMPTY], "");

    expect(ending()).toMatchObject([{ content: NO_ANSWER_MESSAGE, outcome: "error", ending: "error" }]);
    expect(ending()[0]).not.toHaveProperty("stoppedByLimit");
  });

  it("leaves a bot's run that reached its limit on empty replies as stopped by the limit", async () => {
    conversation = { title: "Tidy", botId: "bot1" };
    const costly = { data: { ...EMPTY.data, usage: { prompt_tokens: 0, completion_tokens: 1_000_000 } } };
    await drive(MODEL, [costly], "");

    expect(ending()).toMatchObject([{ stoppedByLimit: true, ending: "credits" }]);
    expect(ending()[0]).not.toHaveProperty("outcome");
  });
});
