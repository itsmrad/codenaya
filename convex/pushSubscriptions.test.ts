// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
/** The example keys of RFC 8291, appendix A. */
const PUBLIC_KEY = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
const PRIVATE_KEY = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw";
const P256DH = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
const AUTH = "BTBZMqHH6r4Tts7J_aSIgg";
const OTHER_AUTH = "AAAZMqHH6r4Tts7J_aSIgg";

const ALL = { needsYou: true, finished: true, failed: true };
const endpoint = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
const device = (name = "laptop") => ({ endpoint: endpoint(name), p256dh: P256DH, auth: AUTH, ...ALL });

const setup = () => convexTest(schema, modules);
type TestConvex = ReturnType<typeof setup>;
const as = (t: TestConvex, subject: string) => t.withIdentity({ subject });
const rows = (t: TestConvex) => t.run((ctx) => ctx.db.query("pushSubscriptions").collect());
const scheduled = (t: TestConvex) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter(({ name }) => name.startsWith("pushSend")),
  );

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  vi.stubEnv("WEB_PUSH_PUBLIC_KEY", PUBLIC_KEY);
  vi.stubEnv("WEB_PUSH_PRIVATE_KEY", PRIVATE_KEY);
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("a device", () => {
  test("is saved, changed and removed by its owner", async () => {
    const t = setup();
    const alice = as(t, ALICE);
    await alice.mutation(api.pushSubscriptions.save, device());
    await alice.mutation(api.pushSubscriptions.save, { ...device(), finished: false });

    expect(await rows(t)).toHaveLength(1);
    expect(await alice.query(api.pushSubscriptions.getDevice, { endpoint: endpoint("laptop") })).toEqual({
      publicKey: PUBLIC_KEY,
      alerts: { ...ALL, finished: false },
    });
    await alice.mutation(api.pushSubscriptions.remove, { endpoint: endpoint("laptop") });
    expect(await rows(t)).toEqual([]);
  });

  test("can't be seen or removed by another user, or by nobody", async () => {
    const t = setup();
    await as(t, ALICE).mutation(api.pushSubscriptions.save, device());
    const bob = as(t, BOB);

    expect((await bob.query(api.pushSubscriptions.getDevice, { endpoint: endpoint("laptop") })).alerts).toBeNull();
    await bob.mutation(api.pushSubscriptions.remove, { endpoint: endpoint("laptop") });
    expect(await rows(t)).toMatchObject([{ userId: ALICE }]);

    const refused = { data: { code: "UNAUTHENTICATED" } };
    await expect(t.query(api.pushSubscriptions.getDevice, {})).rejects.toMatchObject(refused);
    await expect(t.mutation(api.pushSubscriptions.save, device())).rejects.toMatchObject(refused);
    await expect(t.mutation(api.pushSubscriptions.remove, { endpoint: endpoint("laptop") })).rejects.toMatchObject(refused);
  });

  test("is not saved for a deleted account", async () => {
    const t = setup();
    await t.run((ctx) => ctx.db.insert("users", { clerkUserId: ALICE, name: "", updatedAt: 0, deletedAt: 1 }));
    await expect(as(t, ALICE).mutation(api.pushSubscriptions.save, device()))
      .rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    expect(await rows(t)).toEqual([]);
  });

  test("moves to the next user of the same browser, never to someone who only knows its address", async () => {
    const t = setup();
    await as(t, ALICE).mutation(api.pushSubscriptions.save, device());
    const bob = as(t, BOB);

    await expect(bob.mutation(api.pushSubscriptions.save, { ...device(), auth: OTHER_AUTH }))
      .rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    await expect(bob.mutation(api.pushSubscriptions.save, { ...device(), p256dh: PUBLIC_KEY }))
      .rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    expect(await rows(t)).toMatchObject([{ userId: ALICE, auth: AUTH, p256dh: P256DH }]);

    await bob.mutation(api.pushSubscriptions.save, device());
    expect(await rows(t)).toMatchObject([{ userId: BOB }]);
  });

  test.each([
    { name: "address", change: { endpoint: "https://evil.example/send" } },
    { name: "public key", change: { p256dh: "short" } },
    { name: "secret", change: { auth: "short" } },
  ])("is refused with a wrong $name", async ({ change }) => {
    const t = setup();
    await expect(as(t, ALICE).mutation(api.pushSubscriptions.save, { ...device(), ...change }))
      .rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect(await rows(t)).toEqual([]);
  });

  test("replaces the one seen longest ago when a person has ten", async () => {
    const t = setup();
    const alice = as(t, ALICE);
    await as(t, BOB).mutation(api.pushSubscriptions.save, device("bob"));
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(1000);
      await alice.mutation(api.pushSubscriptions.save, device(`d${i}`));
    }
    vi.advanceTimersByTime(1000);
    await alice.mutation(api.pushSubscriptions.save, device("d0")); // seen again
    vi.advanceTimersByTime(1000);
    await alice.mutation(api.pushSubscriptions.save, device("new"));

    const left = (await rows(t)).map((row) => row.endpoint);
    expect(left).toHaveLength(11);
    expect(left).not.toContain(endpoint("d1"));
    expect(left).toEqual(expect.arrayContaining(["bob", "d0", "d2", "new"].map(endpoint)));
  });
});

test.each([
  { name: "missing", key: "" },
  { name: "not a key", key: "hello" },
])("there is no public key while the private one is $name", async ({ key }) => {
  vi.stubEnv("WEB_PUSH_PRIVATE_KEY", key);
  expect((await as(setup(), ALICE).query(api.pushSubscriptions.getDevice, {})).publicKey).toBeNull();
});

describe("a run's alert", () => {
  const seedRun = (t: TestConvex) =>
    t.run(async (ctx) => {
      const projectId = await ctx.db.insert("projects", { name: "Secret plans", ownerId: ALICE, updatedAt: 1 });
      const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
      const messageId = await ctx.db.insert("messages", {
        conversationId, projectId, role: "assistant", content: "", status: "processing",
      });
      return { projectId, messageId };
    });
  const end = (t: TestConvex, messageId: Id<"messages">, fields: { outcome?: "error"; buildUnchecked?: true } = {}) =>
    t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content: "Done", ...fields });

  test.each([
    { name: "finished", fields: {}, kind: "finished" },
    { name: "failed", fields: { outcome: "error" as const }, kind: "failed" },
    { name: "only its build could not be checked", fields: { outcome: "error" as const, buildUnchecked: true as const }, kind: "finished" },
  ])("is scheduled once: $name", async ({ fields, kind }) => {
    const t = setup();
    const { projectId, messageId } = await seedRun(t);
    await as(t, ALICE).mutation(api.pushSubscriptions.save, device());
    await as(t, ALICE).mutation(api.pushSubscriptions.save, device("phone"));
    await end(t, messageId, fields);
    await end(t, messageId, fields); // a repeated step
    expect((await scheduled(t)).map(({ args }) => args[0])).toMatchObject([{ userId: ALICE, projectId, kind }]);
  });

  test("is not scheduled for an answer beside a run", async () => {
    const t = setup();
    const { messageId } = await seedRun(t);
    await t.run((ctx) => ctx.db.patch("messages", messageId, { aside: true, mode: "plan" }));
    await as(t, ALICE).mutation(api.pushSubscriptions.save, device());
    await end(t, messageId);
    expect(await scheduled(t)).toEqual([]);
  });

  test("is not scheduled for a cancelled run", async () => {
    const t = setup();
    const { messageId } = await seedRun(t);
    await as(t, ALICE).mutation(api.pushSubscriptions.save, device());
    await t.mutation(api.system.updateMessageStatus, { internalKey: INTERNAL_KEY, messageId, status: "cancelled" });
    expect(await scheduled(t)).toEqual([]);
  });

  test.each([
    { name: "a bot with nothing to report", bot: true, content: "Nothing to report.", kinds: [] },
    { name: "a bot that found something", bot: true, content: "The build is slow.", kinds: ["finished"] },
    { name: "a bot that failed", bot: true, content: "Nothing to report.", outcome: "error" as const, kinds: ["failed"] },
    { name: "a person's run with the same words", bot: false, content: "Nothing to report.", kinds: ["finished"] },
  ])("for $name: $kinds", async ({ bot, content, outcome, kinds }) => {
    const t = setup();
    const { projectId, messageId } = await seedRun(t);
    if (bot) {
      await t.run(async (ctx) => {
        const botId = await ctx.db.insert("bots", {
          projectId, ownerId: ALICE, name: "Tidy", instructions: "Tidy up", model: { modelId: "auto" }, toolNames: [],
          skillKeys: [], connectionIds: [], creditsPerRun: 5, creditsPerDay: 50, enabled: true, consecutiveFailures: 0, updatedAt: 1,
        });
        await ctx.db.insert("botRuns", {
          botId, botName: "Tidy", projectId, ownerId: ALICE, dedupeKey: "k", depth: 0, status: "running", reservedCredits: 5, messageId,
        });
      });
    }
    await as(t, ALICE).mutation(api.pushSubscriptions.save, device());
    await t.mutation(api.system.updateMessageContent, { internalKey: INTERNAL_KEY, messageId, content, outcome });
    expect((await scheduled(t)).map(({ args }) => args[0].kind)).toEqual(kinds);
  });

  test.each([
    { name: "the kind is off", user: ALICE, alerts: { ...ALL, finished: false }, key: PRIVATE_KEY },
    { name: "only another user has a device", user: BOB, alerts: ALL, key: PRIVATE_KEY },
    { name: "the keys are missing", user: ALICE, alerts: ALL, key: "" },
  ])("is not scheduled when $name, and the run still ends", async ({ user, alerts, key }) => {
    const t = setup();
    const { messageId } = await seedRun(t);
    await as(t, user).mutation(api.pushSubscriptions.save, { ...device(), ...alerts });
    vi.stubEnv("WEB_PUSH_PRIVATE_KEY", key);
    await end(t, messageId);
    expect(await scheduled(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get("messages", messageId))).toMatchObject({ status: "completed" });
  });

  test("reaches each device that wants it, encrypted, and drops the ones that are gone", async () => {
    const t = setup();
    const { messageId } = await seedRun(t);
    const alice = as(t, ALICE);
    await alice.mutation(api.pushSubscriptions.save, device("laptop"));
    await alice.mutation(api.pushSubscriptions.save, device("gone"));
    await alice.mutation(api.pushSubscriptions.save, device("busy"));
    await alice.mutation(api.pushSubscriptions.save, { ...device("quiet"), finished: false });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockImplementation(async (url) =>
      new Response(null, { status: url.endsWith("gone") ? 410 : url.endsWith("busy") ? 503 : 201 }));

    await end(t, messageId);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock.mock.calls.map(([url]) => url).sort()).toEqual(["busy", "gone", "laptop"].map(endpoint));
    const [, init] = fetchMock.mock.calls[0];
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(init.headers).toMatchObject({ "Content-Encoding": "aes128gcm", TTL: "86400" });
    expect(new TextDecoder().decode(init.body as Uint8Array)).not.toContain("finished");
    expect((await rows(t)).map((row) => row.endpoint)).toEqual(["laptop", "busy", "quiet"].map(endpoint));
    // Neither the address nor a key is logged.
    expect(warn.mock.calls).toEqual([["[push] finished alert refused with status 503"]]);
  });

  test("goes to nobody when the device was turned off in between", async () => {
    const t = setup();
    const { messageId } = await seedRun(t);
    await as(t, ALICE).mutation(api.pushSubscriptions.save, device());
    await end(t, messageId);
    await as(t, ALICE).mutation(api.pushSubscriptions.remove, { endpoint: endpoint("laptop") });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

test.each(["approval", "question"])("one %s for the owner is one alert, which ends with it", async (kind) => {
  const t = setup();
  await as(t, ALICE).mutation(api.pushSubscriptions.save, device());
  const args = await t.run(async (ctx) => {
    const now = Date.now();
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: now });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: now });
    const messageId = await ctx.db.insert("messages", {
      conversationId, projectId, role: "assistant", content: "", status: "processing",
    });
    const userConnectionId = await ctx.db.insert("userConnections", {
      userId: ALICE, providerId: "github", label: "GitHub", authMode: "none", serverUrl: "https://example.com/mcp",
      credentialRef: "ref", status: "active", maskedPreview: "", scopes: [], createdAt: now, updatedAt: now,
      kekProvider: "local", kekKeyId: "k", wrappedDek: "d", ciphertext: "c", iv: "i", authTag: "a",
    });
    const projectConnectionId = await ctx.db.insert("projectConnections", {
      projectId, ownerId: ALICE, userConnectionId, enabled: true, readOnly: false, providerScope: {},
      writeApproved: true, createdAt: now, updatedAt: now,
    });
    return { projectId, messageId, projectConnectionId, expiresAt: now + 60_000 };
  });
  const ask = () => kind === "approval"
    ? t.mutation(api.system.createMcpApproval, {
      internalKey: INTERNAL_KEY, providerId: "github", toolName: "delete_repo", argsPreview: "{}", mcpInvocationId: "one", ...args,
    })
    : t.mutation(api.runQuestions.create, {
      internalKey: INTERNAL_KEY, messageId: args.messageId, invocationId: "one", expiresAt: args.expiresAt,
      question: "Delete a.ts?", options: [{ id: "yes", label: "Delete" }],
    });
  await ask();
  await ask(); // a replayed step
  expect((await scheduled(t)).map((job) => job.args[0])).toEqual([
    { userId: ALICE, projectId: args.projectId, kind: "needsYou", expiresAt: args.expiresAt },
  ]);
});
