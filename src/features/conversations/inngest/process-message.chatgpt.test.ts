/**
 * Runs on a user's ChatGPT plan (ADR 0025) in a real `processMessage`. Convex and OpenAI are
 * fakes; the relay itself is tested in `convex/modelRelay.test.ts`.
 */

import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});
vi.mock("@/features/ai-providers/server/sealed-key", () => ({
  openProviderKey: async () => JSON.stringify({ accessToken: "user-access-token", refreshToken: "user-refresh-token", idToken: "user-id-token" }),
  sealProviderKey: async () => ({ secretRef: "s2" }),
}));

import { LIMIT_CODE } from "@/features/ai-providers/server/chatgpt/failures";
import { type PlanClaim, RELAY_CLAIM_HEADER, RELAY_FAILED, openForRelay, readRelayClaim } from "@/features/ai-providers/server/relay-claim";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { endingCard } from "../ending-card";
import { type Inference, drive, text, toolCall } from "./process-message.driver";

const SITE = "https://happy-otter-123.eu-west-1.convex.site";
const RELAY = `${SITE}/model-relay`;
const MODEL = { keyId: "key_1", modelId: "model-a" };
const failed = (code: string): Inference => ({ data: { type: "error", error: { type: "relay_error", message: `${RELAY_FAILED}: ${code}` } } });

let account: Record<string, unknown>;
let models: () => Response;
const mutationArgs = (name: string) =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);
const ended = () => mutationArgs("system:updateMessageContent").at(-1);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.stubEnv("CHAT_STREAMING", "");
  vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", SITE);
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
  vi.stubEnv("CHATGPT_CLIENT_ID", "");
  vi.stubEnv("VERCEL", "");
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  account = {
    _id: "key_1", userId: "user_1", provider: "chatgpt", label: "ChatGPT", status: "active", secretRef: "s1",
    models: [{ id: "model-a", label: "Model A" }], chatgpt: { subject: "sub", clientId: "client", accessExpiresAt: Date.now() + 3_600_000 },
  };
  models = () => Response.json({ models: [{ slug: "model-a", display_name: "Model A", visibility: "list" }] });
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) =>
    String(url).startsWith("https://api.openai.com/v1/models") ? models()
      : String(url).endsWith("/oauth/token") ? Response.json({ error: { code: "refresh_token_invalidated" } }, { status: 400 })
        : new Response("{}")));
  mocks.query.mockImplementation(async (ref) => ({
    "system:getConversationById": { title: DEFAULT_CONVERSATION_TITLE },
    "system:getProjectById": { ownerId: "user_1" },
    "system:getAiProviderKeyForRun": account,
    "system:getRecentMessages": [],
    "system:getProjectMcpConnections": [],
    "system:getProjectFiles": [{ _id: "f1", name: "index.ts", type: "file" }],
    "system:getProjectSkills": [],
  } as Record<string, unknown>)[getFunctionName(ref)]);
  mocks.mutation.mockImplementation(async (ref) => ({
    "credits:claimExecution": { allowed: true, limit: null, runModel: { ...MODEL, label: "Model A" } },
    "aiProviders:claimChatGptRefresh": "acquired",
  } as Record<string, unknown>)[getFunctionName(ref)] ?? null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a run on a ChatGPT plan", () => {
  it("makes every call through the relay, and keeps the user's tokens out of all Inngest gets", async () => {
    const outcome = await drive(MODEL, [{ data: toolCall("listFiles") }, { data: text("Listed the files.") }]);
    expect(outcome.data).toMatchObject({ success: true });
    expect(ended()).toMatchObject({ content: "Listed the files." });
    expect(outcome.inferenceUrls.length).toBeGreaterThanOrEqual(2);
    expect(new Set(outcome.inferenceUrls)).toEqual(new Set([RELAY]));
    for (const headers of outcome.inferenceHeaders) {
      const claim = await readRelayClaim(headers[RELAY_CLAIM_HEADER], "ik") as PlanClaim;
      expect(claim).toMatchObject({ messageId: "m1", provider: "chatgpt", apiUrl: "https://api.openai.com/v1", lastTry: false });
      expect(await openForRelay(claim, "ik")).toBe("user-access-token");
    }
    const seen = JSON.stringify([
      outcome, ...(["log", "info", "warn", "error"] as const).map((level) => vi.mocked(console[level]).mock.calls),
      // A claim is base64, which would hide a token from the search.
      outcome.inferenceHeaders.map((headers) => atob(headers[RELAY_CLAIM_HEADER].split(".")[0].replaceAll("-", "+").replaceAll("_", "/"))),
    ]);
    expect(seen).not.toMatch(/user-(access|refresh|id)-token/);
  });

  it("tells the relay when a call is the last try", async () => {
    const outcome = await drive(MODEL, [{ data: text("Hi.") }], undefined, {}, { attempt: 3 });
    expect(await readRelayClaim(outcome.inferenceHeaders[0][RELAY_CLAIM_HEADER], "ik")).toMatchObject({ lastTry: true });
  });

  it.each([
    [LIMIT_CODE, "plan_limit", "reached a usage limit", { kind: "link", label: "Manage usage", href: "https://chatgpt.com/settings/usage" }],
    ["subscription_sharing_user_not_eligible", "key", "doesn't allow this ChatGPT account", { kind: "link", label: "Open AI providers" }],
    ["context_length_exceeded", "refused", "Pick another model", { kind: "model" }],
    ["incomplete", "error", "didn't finish its answer", undefined],
  ])("ends on %s with a clear message, and on nothing else's cost", async (code, ending, message, action) => {
    const outcome = await drive(MODEL, [failed(code)]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(new Set(outcome.inferenceUrls)).toEqual(new Set([RELAY]));
    expect(ended()).toMatchObject({ ending, outcome: "error", content: expect.stringContaining(message) });
    // The account itself still works.
    expect(mutationArgs("system:updateAiProviderKeyStatus")).toEqual([]);
    if (action) {
      expect(endingCard({ status: "failed", ending, content: ended().content } as never)?.action).toMatchObject(action);
    }
  });

  it("stops before the first call when OpenAI ended the sign-in, marks the account and says how to connect again", async () => {
    models = () => new Response("{}", { status: 401 });
    const outcome = await drive(MODEL, []);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceUrls).toEqual([]);
    expect(ended()).toMatchObject({ ending: "key", content: expect.stringMatching(/sign-in has ended\. Reconnect it in \[/) });
    expect(mutationArgs("aiProviders:endChatGptRefresh")).toEqual([expect.objectContaining({ outcome: { kind: "signed_out" } })]);
    expect(mutationArgs("system:updateAiProviderKeyStatus")).toEqual([expect.objectContaining({ keyId: "key_1", status: "invalid" })]);
  });

  it("does the same when it ends between two calls", async () => {
    mocks.mutation.mockImplementation(async (ref, args) => {
      const name = getFunctionName(ref);
      // Disconnected while the first call was under way.
      if (args.endedTurn !== undefined) account.status = "invalid";
      return name === "credits:claimExecution" ? { allowed: true, limit: null, runModel: { ...MODEL, label: "Model A" } } : null;
    });
    const outcome = await drive(MODEL, [{ data: toolCall("listFiles") }, { data: text("Not reached.") }]);
    expect(outcome.inferenceUrls).toHaveLength(1);
    expect(ended()).toMatchObject({ ending: "key", content: expect.stringContaining("Reconnect it in") });
  });

  it("refuses an account of another user, and one on a server without a ChatGPT sign-in", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://codenaya.example");
    expect((await drive(MODEL, [])).inferenceUrls).toEqual([]);
    expect(ended()).toMatchObject({ ending: "key", content: expect.stringContaining("can't be used on this server") });

    // `getAiProviderKeyForRun` gives a run nothing but its project owner's keys.
    account = null as never;
    expect((await drive(MODEL, [])).inferenceUrls).toEqual([]);
    expect(ended()).toMatchObject({ ending: "key" });
  });
});
