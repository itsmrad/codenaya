/** The provider refuses the platform's own key during a real `processMessage` run. */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});

import { AI_NOT_CONFIGURED_MESSAGE, AI_UNAVAILABLE_UNCHANGED_MESSAGE } from "../failed-run-reply";
import { drive, text, toolCall } from "./process-message.driver";

const gatewayError = (status: number) => ({
  error: { name: "AIGatewayError", message: `Error making AI request: unsuccessful status code: ${status}` },
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** What the provider answers for the key itself, and for a one-token completion. */
let provider: { key: () => Response; completion: () => Response };
let log: ReturnType<typeof vi.spyOn>;
const providerCalls = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes("openrouter.ai")).map(([, init]) => init?.method);
const replies = () =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === "system:updateMessageContent").map(([, args]) => args);
const run = (inferences: Parameters<typeof drive>[1], options: Parameters<typeof drive>[4] = {}) =>
  drive({ modelId: "x-ai/grok-4.7" }, inferences, undefined, {}, options);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("NEXT_PUBLIC_AI_PROVIDER", "openrouter");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  provider = { key: () => json({ data: { limit_remaining: null } }), completion: () => json({}) };
  vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) =>
    !String(url).includes("openrouter.ai") ? json({}) : init?.method === "POST" ? provider.completion() : provider.key()));
  mocks.query.mockImplementation(async (ref) => ({
    "system:getConversationById": { title: "Existing chat" },
    "system:getProjectById": { ownerId: "user_1" },
    "system:getRecentMessages": [],
    "system:getProjectMcpConnections": [],
    "system:getProjectFiles": [],
    "system:getProjectSkills": [],
  } as Record<string, unknown>)[getFunctionName(ref)]);
  mocks.mutation.mockResolvedValue(null);
});

const expectRefused = (outcome: Awaited<ReturnType<typeof run>>, status: number, content: string) => {
  // Resolved, so Inngest does not try again.
  expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: false } });
  expect(replies()).toEqual([expect.objectContaining({ content, outcome: "error", ending: "key" })]);
  expect(log).toHaveBeenCalledWith(expect.stringContaining(`the platform's own key with HTTP ${status}`));
  expect(JSON.stringify(log.mock.calls)).not.toContain("sk-or-platform");
};

describe("a refused platform key", () => {
  it("ends the run before its first call when the key's spending limit is used up", async () => {
    provider.key = () => json({ data: { limit: 5, limit_remaining: 0 } });
    const outcome = await run([]);
    expect(outcome.inferenceUrls).toEqual([]);
    expectRefused(outcome, 403, AI_UNAVAILABLE_UNCHANGED_MESSAGE);
  });

  it.each([401, 402, 403])("ends the run at the first retry, making no other call (%i)", async (status) => {
    // The run started, and its first call failed.
    const before = await run([], {
      cancelWhen: () => mocks.mutation.mock.calls.some(([ref]) => getFunctionName(ref) === "system:upsertMessageSteps"),
    });
    provider.completion = () => json({ error: { message: "no" } }, status);
    const outcome = await run([], { initialStepState: before.stepState, attempt: 1 });
    expect(outcome.inferenceUrls).toEqual([]);
    expectRefused(outcome, status, AI_UNAVAILABLE_UNCHANGED_MESSAGE);
  });

  it("ends the run when only the failed call tells", async () => {
    expectRefused(await run([gatewayError(403)]), 403, AI_UNAVAILABLE_UNCHANGED_MESSAGE);
  });

  it("does not say that nothing was changed once the model has answered", async () => {
    expectRefused(await run([{ data: toolCall("listFiles") }, gatewayError(403)]), 403, AI_NOT_CONFIGURED_MESSAGE);
  });
});

describe("a provider that is down or busy", () => {
  it.each([429, 503])("keeps its retries (%i)", async (status) => {
    provider.key = provider.completion = () => json({}, status);
    const retried = await run([{ data: text("Done.") }], { attempt: 1 });
    expect(retried.inferenceUrls).toHaveLength(1);
    expect(replies()).toEqual([expect.objectContaining({ content: "Done." })]);
  });

  it("fails as before when they run out", async () => {
    expect(await run([gatewayError(503)])).toMatchObject({ finalType: "function-rejected" });
    expect(replies()).toEqual([]);
  });

  it("is asked once at the start, and not again without a retry", async () => {
    await run([{ data: toolCall("listFiles") }, { data: text("Done.") }]);
    expect(providerCalls()).toEqual(["GET"]);
  });
});
