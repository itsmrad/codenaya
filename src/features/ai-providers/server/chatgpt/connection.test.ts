/// <reference types="vite/client" />
/**
 * "Continue with ChatGPT" from the first click to the disconnect: the real routes and the real
 * Convex functions against a fake OpenAI.
 */
import { randomBytes } from "node:crypto";

import { convexTest } from "convex-test";
import { generateKeyPair } from "jose";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ userId: "user_alice" as string | null, convex: {} as Record<string, unknown> }));
vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: mocks.userId }) }));
vi.mock("@/lib/convex-client", () => ({ convex: mocks.convex }));
vi.mock("@/lib/rate-limit", async (original) => ({ ...await original<object>(), checkRateLimit: () => ({ allowed: true }) }));

import { POST as testKey } from "@/app/api/ai-providers/[id]/test/route";
import { GET as callback } from "@/app/api/ai-providers/chatgpt/callback/route";
import { POST as disconnect } from "@/app/api/ai-providers/chatgpt/disconnect/route";
import { POST as start } from "@/app/api/ai-providers/chatgpt/start/route";
import { clearDekCache, resetSecretSealer } from "@/features/integrations/server/crypto";

import { api } from "../../../../../convex/_generated/api";
import schema from "../../../../../convex/schema";
import { chatGptAccess } from "./access";
import { createFakeOpenAi } from "./fake-openai.mock";
import { ChatGptSignedOutError } from "./oauth";

const modules = import.meta.glob("../../../../../convex/**/*.ts");
const internalKey = "test-internal-key";
const setup = () => convexTest(schema, modules);
let t: ReturnType<typeof setup>;
// OpenAI's keys are fetched once per process, so one server serves all tests.
const openai = await createFakeOpenAi();
const initial = { ...openai };
let logs: ReturnType<typeof vi.spyOn>[];

beforeEach(() => {
  t = setup();
  Object.assign(mocks.convex, { query: t.query, mutation: t.mutation });
  mocks.userId = "user_alice";
  Object.assign(openai, { ...initial, calls: [], claims: {}, live: { access: new Set(), refresh: new Set() } });
  vi.unstubAllEnvs();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.stubEnv("CODENAYA_KEK_PROVIDER", "local");
  vi.stubEnv("CODENAYA_LOCAL_KEK", randomBytes(32).toString("base64"));
  vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", "https://relay.example.convex.site");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
  vi.stubEnv("CHATGPT_CLIENT_ID", "");
  vi.stubEnv("VERCEL", "");
  resetSecretSealer();
  clearDekCache();
  vi.stubGlobal("fetch", openai.fetch);
  vi.restoreAllMocks();
  logs = (["log", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});

const begin = async () => (await (await start()).json()) as { ok: boolean; authorizationUrl: string; error?: string };
const finish = async (url: string) => {
  const response = await callback(new Request(url));
  return { status: response.status, html: await response.text() };
};
const connect = async () => finish(openai.approve((await begin()).authorizationUrl));
const row = (userId = "user_alice") => t.query(api.aiProviders.getChatGpt, { internalKey, userId });
const flows = () => t.run((ctx) => ctx.db.query("oauthFlowStates").collect());
const access = (refused?: string) => chatGptAccess({ internalKey, read: () => row(), refused });
/** Makes the stored access token look `ms` away from its end. */
const expiresIn = (ms: number) => t.run(async (ctx) => {
  const { _id, chatgpt } = (await ctx.db.query("aiProviderKeys").first())!;
  await ctx.db.patch("aiProviderKeys", _id, { chatgpt: { ...chatgpt!, accessExpiresAt: Date.now() + ms } });
});

describe("signing in", () => {
  it("goes on from 127.0.0.1, where OpenAI sends it, to the localhost the user is signed in on", async () => {
    const path = "/api/ai-providers/chatgpt/callback?code=a%2Bb&state=s";
    // As Next.js calls it: the URL names the server's own host, only the header the one that was asked.
    const response = await callback(new Request(`http://localhost:3000${path}`, { headers: { host: "127.0.0.1:3000" } }));
    expect([response.status, response.headers.get("location")]).toEqual([307, `http://localhost:3000${path}`]);
  });

  it("registers the app on localhost, stores the account sealed and lists its models", async () => {
    const { authorizationUrl } = await begin();
    const asked = Object.fromEntries(new URL(authorizationUrl).searchParams);
    expect(authorizationUrl).toMatch(/^https:\/\/auth\.openai\.com\/api\/accounts\/authorize\?/);
    expect(asked).toMatchObject({
      client_id: "dynamic_agent_client", agent_name_hint: "Codenaya", response_type: "code", code_challenge_method: "S256",
      redirect_uri: "http://127.0.0.1:3000/api/ai-providers/chatgpt/callback", resource: "https://api.openai.com/v1",
      scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
      ext_agent_host_id: expect.stringMatching(/^urn:uuid:/),
    });

    const { status, html } = await finish(openai.approve(authorizationUrl));
    expect(html).toContain("ChatGPT is connected");
    expect(status).toBe(200);
    expect(openai.to("/oauth/token")[0].form.get("client_id")).toBe("issued-client-1");

    const [key] = await t.withIdentity({ subject: "user_alice" }).query(api.aiProviders.list, {});
    expect(key).toMatchObject({
      provider: "chatgpt", status: "active", maskedPreview: "someone@example.com",
      models: [{ id: "model-a", label: "Model A" }, { id: "model-b", label: "Model B" }],
    });
    // Neither what the browser reads nor the database has a token, or what would open one.
    const [token] = openai.live.access;
    const [refresh] = openai.live.refresh;
    for (const secret of [token, refresh]) {
      expect(JSON.stringify([await row(), key, html])).not.toContain(secret);
      expect(JSON.stringify(logs.flatMap((spy) => spy.mock.calls))).not.toContain(secret);
    }
    expect(JSON.stringify(key)).not.toMatch(/ciphertext|wrappedDek|subject|clientId/);
    expect(await access()).toMatchObject({ accessToken: token, apiUrl: "https://api.openai.com/v1" });
  });

  it("uses a sign-in's state once", async () => {
    const back = openai.approve((await begin()).authorizationUrl);
    expect((await finish(back)).status).toBe(200);
    expect(await flows()).toEqual([]);
    expect((await finish(back)).html).toContain("no longer valid");
  });

  it("refuses a state it never gave out, one that is too old and one of another Codenaya user", async () => {
    const back = openai.approve((await begin()).authorizationUrl);
    const wrong = new URL(back);
    wrong.searchParams.set("state", "guessed");
    expect((await finish(wrong.href)).html).toContain("no longer valid");

    mocks.userId = "user_bob";
    expect((await finish(back)).html).toContain("different Codenaya account");
    // Used up by the attempt, also for the user it belongs to.
    mocks.userId = "user_alice";
    expect((await finish(back)).html).toContain("no longer valid");

    const late = openai.approve((await begin()).authorizationUrl);
    await t.run(async (ctx) => {
      const flow = (await ctx.db.query("oauthFlowStates").first())!;
      await ctx.db.patch("oauthFlowStates", flow._id, { expiresAt: Date.now() - 1 });
    });
    expect((await finish(late)).html).toContain("took too long");

    mocks.userId = null;
    expect((await finish(late)).html).toContain("session expired");
    expect((await start()).status).toBe(401);
    expect(openai.to("/oauth/token")).toEqual([]);
    expect(await row()).toBeNull();
  });

  it.each<[string, Record<string, unknown>]>([
    ["another nonce", { nonce: "other" }],
    ["another audience", { aud: "other-client" }],
    ["another issuer", { iss: "https://evil.example" }],
    ["an expiry in the past", { exp: 1 }],
    ["no subject", { sub: undefined }],
  ])("refuses an ID token with %s", async (_, claims) => {
    openai.claims = claims;
    expect((await connect()).html).toContain("be verified");
    expect(await row()).toBeNull();
  });

  it("refuses an ID token that OpenAI didn't sign", async () => {
    openai.signingKey = (await generateKeyPair("RS256")).privateKey;
    expect((await connect()).html).toContain("be verified");
    expect(await row()).toBeNull();
  });

  it("refuses an answer of another issuer, or without the client it registered", async () => {
    const answers: Record<string, string>[] = [{ iss: "https://evil.example" }, { client_id: "dynamic_agent_client" }];
    for (const answer of answers) {
      const { status } = await finish(openai.approve((await begin()).authorizationUrl, answer));
      expect(status).toBe(400);
    }
    expect(openai.to("/oauth/token")).toEqual([]);
  });

  it("keeps nothing and signs out again when the plan wasn't allowed, or has no models", async () => {
    openai.scope = "openid profile email offline_access";
    expect((await connect()).html).toContain("may not use your ChatGPT plan");
    openai.scope = initial.scope;
    openai.models = [];
    expect((await connect()).html).toContain("lists no models");
    expect(await row()).toBeNull();
    expect(openai.live.refresh.size).toBe(0);
  });

  it("says so when the user declined", async () => {
    const back = new URL(openai.approve((await begin()).authorizationUrl));
    back.searchParams.delete("code");
    back.searchParams.set("error", "access_denied");
    expect((await finish(back.href)).html).toContain("declined");
  });

  it("reconnects the same account with the client it was given, and no other account", async () => {
    await connect();
    const before = await row();
    const { authorizationUrl } = await begin();
    const asked = new URL(authorizationUrl).searchParams;
    expect(asked.get("client_id")).toBe("issued-client-1");
    expect(asked.get("login_hint")).toBe("someone@example.com");
    expect(asked.get("agent_name_hint")).toBeNull();
    expect((await finish(openai.approve(authorizationUrl))).status).toBe(200);
    const after = await row();
    expect(after!._id).toBe(before!._id);
    expect(after!.secretRef).not.toBe(before!.secretRef);

    openai.account = { sub: "openai-user-2", email: "other@example.com" };
    expect((await connect()).html).toContain("different ChatGPT account");
    expect((await row())!.secretRef).toBe(after!.secretRef);
  });
});

describe("where it is offered", () => {
  const offered = async () => (await start()).status === 200;

  it("is off on a public site without a client, on Vercel and without the relay", async () => {
    expect(await offered()).toBe(true);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://codenaya.example");
    expect(await offered()).toBe(false);
    expect((await finish("https://codenaya.example/api/ai-providers/chatgpt/callback?state=x&code=y")).html).toContain("can't be used on this server");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
    vi.stubEnv("VERCEL", "1");
    expect(await offered()).toBe(false);
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", "");
    expect(await offered()).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", "https://relay.example.convex.site");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    expect(await offered()).toBe(false);
  });

  it("uses the client, secret, scopes and API address a hosted site is given", async () => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://codenaya.example");
    vi.stubEnv("CHATGPT_CLIENT_ID", "oaiapp_1");
    vi.stubEnv("CHATGPT_CLIENT_SECRET", "client-secret");
    vi.stubEnv("CHATGPT_SCOPES", "openid chatgpt.tokens.use.direct");
    vi.stubEnv("CHATGPT_API_URL", "https://other.openai.com/v2/");
    const { authorizationUrl } = await begin();
    const asked = Object.fromEntries(new URL(authorizationUrl).searchParams);
    expect(asked).toMatchObject({
      client_id: "oaiapp_1", scope: "openid chatgpt.tokens.use.direct", resource: "https://other.openai.com/v2",
      redirect_uri: "https://codenaya.example/api/ai-providers/chatgpt/callback",
    });
    expect(asked).not.toHaveProperty("ext_agent_host_id");
    expect(authorizationUrl).not.toContain("client-secret");
    expect((await finish(openai.approve(authorizationUrl))).status).toBe(200);
    expect(openai.to("/oauth/token")[0].form.get("client_secret")).toBe("client-secret");
    expect(openai.to("/models")[0].url).toBe("https://other.openai.com/v2/models");
  });

  it("sends tokens to no address but OpenAI's", async () => {
    vi.stubEnv("CHATGPT_API_URL", "https://api.openai.com.evil.example/v1");
    expect(await offered()).toBe(false);
  });
});

describe("refreshing", () => {
  it("asks once for two runs that need a new token at the same moment, and both get it", async () => {
    await connect();
    await expiresIn(60_000);
    const [one, two] = await Promise.all([access(), access()]);
    expect(openai.to("/oauth/token")).toHaveLength(2);
    expect(two.accessToken).toBe(one.accessToken);
    expect(openai.live.access.has(one.accessToken)).toBe(true);
    // The next refresh works too: the new refresh token was the one that was kept.
    await expiresIn(0);
    expect((await access()).accessToken).not.toBe(one.accessToken);
    expect(await row()).toMatchObject({ status: "active" });
  });

  it("renews a token OpenAI turned down before its time", async () => {
    await connect();
    const first = await access();
    const next = await access(first.secretRef);
    expect(next.accessToken).not.toBe(first.accessToken);
  });

  it("keeps the sign-in when OpenAI can't be asked", async () => {
    await connect();
    await expiresIn(0);
    openai.refresh = () => new Response("down", { status: 503 });
    await expect(access()).rejects.not.toBeInstanceOf(ChatGptSignedOutError);
    openai.refresh = () => { throw new TypeError("fetch failed"); };
    await expect(access()).rejects.not.toBeInstanceOf(ChatGptSignedOutError);
    expect(await row()).toMatchObject({ status: "active" });
    openai.refresh = undefined;
    expect(openai.live.access.has((await access()).accessToken)).toBe(true);
  });

  it("marks the account when OpenAI ended its sign-in, until it is connected again", async () => {
    await connect();
    await expiresIn(0);
    openai.signedOut = true;
    await expect(access()).rejects.toBeInstanceOf(ChatGptSignedOutError);
    expect(await row()).toMatchObject({ status: "invalid" });
    openai.signedOut = false;
    expect((await connect()).status).toBe(200);
    expect(await row()).toMatchObject({ status: "active" });
  });

  it("can't bring back an account that was disconnected meanwhile", async () => {
    await connect();
    await expiresIn(0);
    openai.refresh = async () => {
      openai.refresh = undefined;
      await disconnect();
      return Response.json({ access_token: "late", refresh_token: "late", expires_in: 3600 });
    };
    await access().catch(() => {});
    expect(await row()).toBeNull();
  });
});

describe("the Test button", () => {
  const test = async (id: string) => {
    const response = await testKey(new Request("http://localhost"), { params: Promise.resolve({ id }) });
    return { status: response.status, error: ((await response.json()) as { error?: string }).error };
  };

  it("brings the models up to date, and says when the sign-in has ended", async () => {
    await connect();
    const { _id } = (await row())!;
    openai.models = [{ slug: "model-c", display_name: "Model C", visibility: "list" }];
    expect((await test(_id)).status).toBe(200);
    expect((await row())!.models).toEqual([{ id: "model-c", label: "Model C" }]);
    openai.signedOut = true;
    expect(await test(_id)).toMatchObject({ status: 400, error: expect.stringContaining("Reconnect") });
    expect(await row()).toMatchObject({ status: "invalid" });
  });

  it("refuses another user's account", async () => {
    await connect();
    const { _id } = (await row())!;
    const asked = openai.calls.length;
    mocks.userId = "user_bob";
    expect((await test(_id)).status).toBe(404);
    expect(openai.calls).toHaveLength(asked);
  });
});

describe("disconnecting", () => {
  it("ends the session at OpenAI, deletes the tokens and resets the default model", async () => {
    await connect();
    const { _id } = (await row())!;
    const alice = t.withIdentity({ subject: "user_alice" });
    await alice.mutation(api.aiProviders.setPreferences, { defaultKeyId: _id, defaultModelId: "model-a" });
    const [token] = openai.live.refresh;
    expect(await (await disconnect()).json()).toEqual({ ok: true, revoked: true });
    expect(openai.to("/oauth/revoke").map(({ form }) => form.get("token"))).toEqual([token]);
    expect(await row()).toBeNull();
    expect((await alice.query(api.aiProviders.getPreferences, {})).defaultKeyId).toBeNull();
  });

  it("deletes the tokens and says so when OpenAI didn't confirm", async () => {
    await connect();
    openai.revokeStatus = 400;
    expect(await (await disconnect()).json()).toEqual({ ok: true, revoked: false });
    expect(await row()).toBeNull();
  });

  it("touches only the caller's own account", async () => {
    await connect();
    mocks.userId = "user_bob";
    await disconnect();
    expect(openai.to("/oauth/revoke")).toEqual([]);
    expect(await row()).not.toBeNull();
  });
});
