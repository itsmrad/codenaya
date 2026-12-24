// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { Webhook } from "svix";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { CASCADE_BATCH_SIZE } from "./projectCascade";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

// A throwaway Svix secret; production uses the one from the Clerk dashboard.
const SECRET = `whsec_${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))))}`;

const ALICE = "user_alice";
const BOB = "user_bob";

function signedRequest(event: unknown, secret = SECRET) {
  const body = JSON.stringify(event);
  const id = `msg_${crypto.randomUUID()}`;
  const timestamp = new Date();
  return {
    method: "POST",
    headers: {
      "svix-id": id,
      "svix-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "svix-signature": new Webhook(secret).sign(id, timestamp, body),
    },
    body,
  };
}

function userEvent(
  type: "user.created" | "user.updated",
  id: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    type,
    object: "event",
    data: {
      id,
      first_name: "Alice",
      last_name: "Liddell",
      username: null,
      image_url: "https://img.clerk.com/alice.png",
      primary_email_address_id: "idn_1",
      email_addresses: [
        { id: "idn_0", email_address: "old@example.com" },
        { id: "idn_1", email_address: "alice@example.com" },
      ],
      updated_at: 1_000,
      ...overrides,
    },
  };
}

const deletedEvent = (id: string) => ({
  type: "user.deleted",
  object: "event",
  data: { id, deleted: true, object: "user" },
});

const setup = () => convexTest(schema, modules);
type TestConvex = ReturnType<typeof setup>;

const listUsers = (t: TestConvex) =>
  t.run((ctx) => ctx.db.query("users").collect());

/** Gives `ownerId` a project touching every project-scoped table. */
async function seedOwnedData(t: TestConvex, ownerId: string, files = 1) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const projectId = await ctx.db.insert("projects", {
      name: `${ownerId} project`,
      ownerId,
      updatedAt: now,
    });
    for (let i = 0; i < files; i++) {
      await ctx.db.insert("files", {
        projectId,
        name: `file-${i}.ts`,
        type: "file",
        content: "x",
        updatedAt: now,
      });
    }
    const storageId = await ctx.storage.store(new Blob(["binary"]));
    await ctx.db.insert("files", {
      projectId,
      name: "logo.png",
      type: "file",
      storageId,
      updatedAt: now,
    });
    const conversationId = await ctx.db.insert("conversations", {
      projectId,
      title: "Chat",
      updatedAt: now,
    });
    const messageId = await ctx.db.insert("messages", {
      conversationId,
      projectId,
      role: "user",
      content: "hi",
    });
    await ctx.db.insert("activationEvents", {
      name: "project_created",
      userId: ownerId,
      projectId,
      at: now,
      props: { source: "dashboard" },
    });
    await ctx.db.insert("creditLedger", {
      userId: ownerId,
      messageId,
      source: "platform",
      model: "GPT-5.6 Luna",
      inputTokens: 1,
      outputTokens: 1,
      costUsd: 0.01,
      credits: 2,
      updatedAt: now,
    });
    await ctx.db.insert("creditAccounts", {
      userId: ownerId,
      plan: "free",
      periodStartsAt: now,
      periodUsed: 2,
      dayStartsAt: now,
      dayUsed: 2,
    });
    await ctx.db.insert("modelSpend", { userId: ownerId, modelId: "m", periodStartsAt: 0, spentUsd: 0.01 });
    const sealed = {
      kekProvider: "local",
      kekKeyId: "k1",
      wrappedDek: "dek",
      ciphertext: "ct",
      iv: "iv",
      authTag: "tag",
    };
    const userConnectionId = await ctx.db.insert("userConnections", {
      userId: ownerId,
      providerId: "supabase",
      label: "Supabase",
      authMode: "api_key",
      serverUrl: "https://mcp.example.com",
      status: "active",
      credentialRef: `ref-${ownerId}`,
      maskedPreview: "sbp_…1234",
      scopes: [],
      createdAt: now,
      updatedAt: now,
      ...sealed,
    });
    await ctx.db.insert("projectConnections", {
      projectId,
      userConnectionId,
      ownerId,
      enabled: true,
      readOnly: true,
      providerScope: {},
      writeApproved: false,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("projectEnvVars", {
      projectId,
      ownerId,
      key: "API_URL",
      visibility: "public",
      plainValue: "https://api.example.com",
      maskedPreview: "https://…",
      source: "manual",
      updatedAt: now,
    });
    await ctx.db.insert("oauthFlowStates", {
      state: `state-${ownerId}`,
      userId: ownerId,
      providerId: "supabase",
      serverUrl: "https://mcp.example.com",
      redirectUri: "https://app.example.com/callback",
      authServerUrl: "https://auth.example.com",
      createdAt: now,
      expiresAt: now + 60_000,
      ...sealed,
    });
    const showcaseId = await ctx.db.insert("showcaseProjects", {
      projectId,
      ownerId,
      ownerName: ownerId,
      title: "Demo",
      description: "Demo",
      techStack: [],
      designStyle: [],
      category: "web",
      upvotes: 1,
      downvotes: 0,
      viewCount: 1,
      importCount: 0,
      status: "published",
      publishedAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("showcaseEvents", {
      showcaseProjectId: showcaseId,
      userId: ownerId,
      kind: "upvote",
      createdAt: now,
    });
    await ctx.db.insert("showcaseVotes", {
      showcaseProjectId: showcaseId,
      userId: ownerId,
      vote: "up",
      createdAt: now,
    });
    await ctx.db.insert("showcaseViews", {
      showcaseProjectId: showcaseId,
      userId: ownerId,
      viewedAt: now,
    });
    const aiProviderKeyId = await ctx.db.insert("aiProviderKeys", {
      userId: ownerId,
      provider: "openai",
      label: "OpenAI",
      secretRef: `secret-${ownerId}`,
      maskedPreview: "••••1234",
      status: "active",
      createdAt: now,
      updatedAt: now,
      ...sealed,
    });
    await ctx.db.insert("hostingConnections", {
      userId: ownerId, accountId: "team", accountName: "Team", secretRef: `hosting-${ownerId}`,
      maskedPreview: "••••1234", createdAt: now, ...sealed,
    });
    await ctx.db.insert("hostedSites", {
      projectId, accountId: "team", attemptId: "a", state: "ready", startedAt: now, sendsSecrets: false,
    });
    await ctx.db.insert("userAiPreferences", {
      userId: ownerId,
      defaultKeyId: aiProviderKeyId,
      defaultModelId: "gpt-5.6-luna",
      updatedAt: now,
    });
    await ctx.db.insert("userWorkspacePreferences", {
      userId: ownerId,
      workspaceMode: "chat",
      updatedAt: now,
    });
    await ctx.db.insert("pushSubscriptions", {
      userId: ownerId, endpoint: `https://fcm.googleapis.com/${ownerId}`, p256dh: "p", auth: "a",
      needsYou: true, finished: true, failed: true, updatedAt: now,
    });
    await ctx.db.insert("proWaitlist", { email: `${ownerId}@example.com`, userId: ownerId, createdAt: now });
    await ctx.db.insert("promoClaims", {
      userId: ownerId,
      githubUserId: ownerId === ALICE ? 1 : 2,
      githubLogin: ownerId,
      githubCreatedAt: 0,
      opusRunsUsed: 0,
      claimedAt: now,
    });
    await ctx.db.insert("chatAppLinks", { userId: ownerId, dailyLimit: 5, projectId });
    await ctx.db.insert("chatAppRequests", {
      userId: ownerId, requestHash: ownerId, conversationId, responseUrl: "https://hooks.slack.com/x", projectUrl: "https://app.example.com",
    });
    const skillId = await ctx.db.insert("skills", {
      ownerId,
      name: "my-skill",
      description: "Does things",
      body: "Steps",
      source: "user",
      updatedAt: now,
    });
    await ctx.db.insert("projectSkillSettings", {
      projectId,
      ownerId,
      skillKey: `user:${skillId}`,
      enabled: true,
      updatedAt: now,
    });
    return { projectId, conversationId, showcaseId, storageId };
  });
}

const OWNED_TABLES = [
  "projects",
  "files",
  "conversations",
  "messages",
  "userConnections",
  "projectConnections",
  "projectEnvVars",
  "oauthFlowStates",
  "showcaseProjects",
  "showcaseVotes",
  "showcaseEvents",
  "showcaseViews",
  "aiProviderKeys",
  "hostingConnections",
  "hostedSites",
  "userAiPreferences",
  "userWorkspacePreferences",
  "pushSubscriptions",
  "skills",
  "projectSkillSettings",
  "creditLedger",
  "creditAccounts",
  "modelSpend",
  "activationEvents",
  "proWaitlist",
  "promoClaims",
  "chatAppLinks",
  "chatAppRequests",
] as const;

const countRows = (t: TestConvex) =>
  t.run(async (ctx) => {
    const counts: Record<string, number> = {};
    for (const table of OWNED_TABLES) {
      counts[table] = (await ctx.db.query(table).collect()).length;
    }
    return counts;
  });

describe("POST /clerk-users-webhook", () => {
  beforeEach(() => {
    vi.stubEnv("CLERK_WEBHOOK_SECRET", SECRET);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  test("user.created upserts once even when the event is replayed", async () => {
    const t = setup();
    const request = signedRequest(userEvent("user.created", ALICE));

    expect((await t.fetch("/clerk-users-webhook", request)).status).toBe(200);
    expect((await t.fetch("/clerk-users-webhook", request)).status).toBe(200);

    const users = await listUsers(t);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({
      clerkUserId: ALICE,
      email: "alice@example.com",
      name: "Alice Liddell",
      imageUrl: "https://img.clerk.com/alice.png",
      updatedAt: 1_000,
    });
  });

  test("user.updated applies newer profiles and ignores stale ones", async () => {
    const t = setup();
    const { showcaseId } = await seedOwnedData(t, ALICE);
    await t.fetch("/clerk-users-webhook", signedRequest(userEvent("user.created", ALICE)));

    await t.fetch(
      "/clerk-users-webhook",
      signedRequest(
        userEvent("user.updated", ALICE, {
          first_name: "Al",
          last_name: null,
          image_url: "https://img.clerk.com/new.png",
          updated_at: 3_000,
        }),
      ),
    );
    // Delivered late: older than what is stored.
    await t.fetch(
      "/clerk-users-webhook",
      signedRequest(userEvent("user.updated", ALICE, { first_name: "Stale", updated_at: 2_000 })),
    );

    const users = await listUsers(t);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ name: "Al", updatedAt: 3_000 });

    // A field removed in Clerk is removed here too.
    await t.fetch(
      "/clerk-users-webhook",
      signedRequest(userEvent("user.updated", ALICE, {
          first_name: "Al",
          last_name: null,
          image_url: "",
          updated_at: 4_000,
        })),
    );
    expect((await listUsers(t))[0].imageUrl).toBeUndefined();

    const showcase = await t.run((ctx) => ctx.db.get(showcaseId));
    expect(showcase?.ownerName).toBe("Al");
    expect(showcase?.ownerAvatarUrl).toBeUndefined();
  });

  test("rejects a bad signature with 400 and writes nothing", async () => {
    const t = setup();
    const otherSecret = `whsec_${btoa("a-different-secret-entirely!")}`;

    const forged = await t.fetch(
      "/clerk-users-webhook",
      signedRequest(userEvent("user.created", ALICE), otherSecret),
    );
    expect(forged.status).toBe(400);

    const unsigned = await t.fetch("/clerk-users-webhook", {
      method: "POST",
      body: JSON.stringify(userEvent("user.created", ALICE)),
    });
    expect(unsigned.status).toBe(400);

    const tampered = signedRequest(userEvent("user.created", ALICE));
    tampered.body = tampered.body.replace("alice@example.com", "eve@example.com");
    expect((await t.fetch("/clerk-users-webhook", tampered)).status).toBe(400);

    expect(await listUsers(t)).toHaveLength(0);
  });

  test("returns 500 without writing when the secret is not configured", async () => {
    const t = setup();
    const request = signedRequest(userEvent("user.created", ALICE));
    vi.stubEnv("CLERK_WEBHOOK_SECRET", "");

    expect((await t.fetch("/clerk-users-webhook", request)).status).toBe(500);
    expect(await listUsers(t)).toHaveLength(0);
  });

  test("acknowledges unrelated events without writing", async () => {
    const t = setup();
    const response = await t.fetch(
      "/clerk-users-webhook",
      signedRequest({ type: "session.created", object: "event", data: { id: "sess_1" } }),
    );

    expect(response.status).toBe(200);
    expect(await listUsers(t)).toHaveLength(0);
  });

  test("user.deleted purges every owned row in batches and leaves other users alone", async () => {
    vi.useFakeTimers();
    const t = setup();
    // More files than one batch so the purge has to reschedule itself.
    const alice = await seedOwnedData(t, ALICE, 250);
    const bob = await seedOwnedData(t, BOB);
    // Also records Alice's `signed_up`, which the purge must remove too.
    await t.fetch(
      "/clerk-users-webhook",
      signedRequest(userEvent("user.created", ALICE, { created_at: 500 })),
    );

    // Alice voted on Bob's entry; the purge takes that vote back out.
    await t.run(async (ctx) => {
      await ctx.db.insert("showcaseVotes", {
        showcaseProjectId: bob.showcaseId,
        userId: ALICE,
        vote: "up",
        createdAt: Date.now(),
      });
      await ctx.db.patch(bob.showcaseId, { upvotes: 2 });
    });

    const response = await t.fetch("/clerk-users-webhook", signedRequest(deletedEvent(ALICE)));
    expect(response.status).toBe(200);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    await t.run(async (ctx) => {
      for (const table of OWNED_TABLES) {
        const rows = (await ctx.db.query(table).collect()) as Array<{
          ownerId?: string;
          userId?: string;
          projectId?: Id<"projects">;
        }>;
        for (const row of rows) {
          expect(row.ownerId ?? row.userId ?? BOB).toBe(BOB);
          if (row.projectId) expect(row.projectId).not.toBe(alice.projectId);
        }
      }
      expect(await ctx.db.system.get(alice.storageId)).toBeNull();
      expect(await ctx.db.system.get(bob.storageId)).not.toBeNull();
      expect(await ctx.db.get(bob.showcaseId)).toMatchObject({ upvotes: 1 });
    });

    // Running it again changes nothing.
    await t.mutation(internal.users.purgeUserData, { clerkUserId: ALICE });

    // Bob still has exactly his own seed: one of each, plus his 2 files.
    expect(await countRows(t)).toEqual({
      ...Object.fromEntries(OWNED_TABLES.map((table) => [table, 1])),
      files: 2,
    });

    // Alice is a tombstone without profile data, and a late update cannot revive her.
    await t.fetch(
      "/clerk-users-webhook",
      signedRequest(userEvent("user.updated", ALICE, { updated_at: 9_000 })),
    );
    const [tombstone] = await listUsers(t);
    expect(tombstone.clerkUserId).toBe(ALICE);
    expect(tombstone.deletedAt).toBeTypeOf("number");
    expect(tombstone.email).toBeUndefined();
    expect(tombstone.name).toBeUndefined();
  });

  test("user.deleted hides share links at once, before the purge runs", async () => {
    vi.useFakeTimers(); // keeps the scheduled purge from running
    const t = setup();
    const { projectId } = await seedOwnedData(t, ALICE);
    const token = "a".repeat(32);
    await t.run((ctx) => ctx.db.patch("projects", projectId, { shareToken: token }));
    expect(await t.query(api.projects.getShared, { token })).not.toBeNull();

    await t.fetch("/clerk-users-webhook", signedRequest(deletedEvent(ALICE)));

    expect(await t.query(api.projects.getShared, { token })).toBeNull();
    expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.deletingAt).toBeTypeOf("number");
  });

  test("user.deleted stops the replies still being written, in every project at once", async () => {
    vi.useFakeTimers(); // keeps the scheduled purge from running
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-internal-key");
    const t = setup();
    const running: Id<"messages">[] = [];
    for (const owner of [ALICE, ALICE, BOB]) {
      const { projectId, conversationId } = await seedOwnedData(t, owner);
      running.push(await t.run((ctx) =>
        ctx.db.insert("messages", { projectId, conversationId, role: "assistant", content: "", status: "processing" }),
      ));
    }

    await t.fetch("/clerk-users-webhook", signedRequest(deletedEvent(ALICE)));

    const mayCallModel = await Promise.all(running.map(async (messageId) =>
      (await t.mutation(api.credits.startModelCall, { internalKey: "test-internal-key", messageId })).running,
    ));
    expect(mayCallModel).toEqual([false, false, true]);
  });

  test("the purge hides every project before it deletes any, across pages", async () => {
    vi.useFakeTimers(); // each scheduled step is run by hand below
    const t = setup();
    const count = CASCADE_BATCH_SIZE + 1;
    await t.run(async (ctx) => {
      for (let i = 0; i < count; i++) {
        await ctx.db.insert("projects", { name: `p${i}`, ownerId: ALICE, updatedAt: 0 });
      }
    });
    const hidden = () =>
      t.run(async (ctx) => {
        const rows = await ctx.db.query("projects").collect();
        return { total: rows.length, hidden: rows.filter((p) => p.deletingAt !== undefined).length };
      });

    await t.fetch("/clerk-users-webhook", signedRequest(deletedEvent(ALICE)));
    // The webhook hid the first page only; the last project is still visible.
    expect(await hidden()).toEqual({ total: count, hidden: CASCADE_BATCH_SIZE });

    // Next scheduled step (carries the cursor): hides the rest, deletes nothing.
    const [step] = await t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").collect()).filter(
        (job) => job.state.kind === "pending",
      ),
    );
    await t.mutation(internal.users.purgeUserData, step.args[0]);
    expect(await hidden()).toEqual({ total: count, hidden: count });

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await hidden()).total).toBe(0);
  });

  test("user.deleted for a user with no row still purges their data", async () => {
    vi.useFakeTimers();
    const t = setup();
    await seedOwnedData(t, ALICE);

    await t.fetch("/clerk-users-webhook", signedRequest(deletedEvent(ALICE)));
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const counts = await countRows(t);
    expect(Object.values(counts).every((count) => count === 0)).toBe(true);
    expect(await listUsers(t)).toMatchObject([{ clerkUserId: ALICE }]);
  });
});

describe("users.current / users.ensureCurrent", () => {
  test("ensureCurrent creates the row from JWT claims once", async () => {
    const t = setup();
    const asAlice = t.withIdentity({
      subject: ALICE,
      name: "Alice",
      email: "alice@example.com",
    });

    expect(await asAlice.query(api.users.current, {})).toBeNull();
    await asAlice.mutation(api.users.ensureCurrent, {});
    await asAlice.mutation(api.users.ensureCurrent, {});

    expect(await listUsers(t)).toHaveLength(1);
    expect(await asAlice.query(api.users.current, {})).toMatchObject({
      clerkUserId: ALICE,
      name: "Alice",
      email: "alice@example.com",
    });
  });
});

describe("account deletion and waitlist rows matched by email", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("CLERK_WEBHOOK_SECRET", SECRET);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  /** Clerk's fields for a user whose primary address is `email`. */
  const primary = (email: string, verification: { status: string } | null | undefined) => ({
    primary_email_address_id: "idn_1",
    email_addresses: [
      { id: "idn_0", email_address: "second@example.com", verification: { status: "verified" } },
      { id: "idn_1", email_address: email, verification },
    ],
  });
  const verified = { status: "verified" };

  const send = async (t: TestConvex, event: unknown) => {
    expect((await t.fetch("/clerk-users-webhook", signedRequest(event))).status).toBe(200);
  };
  const join = (t: TestConvex, email: string, userId?: string) =>
    t.run((ctx) => ctx.db.insert("proWaitlist", { email, userId, createdAt: 0 }));
  const waitlist = (t: TestConvex) =>
    t.run(async (ctx) => (await ctx.db.query("proWaitlist").collect()).map((row) => row.email).sort());

  test("a verified address is matched whatever its case, and leaves no copy behind", async () => {
    const t = setup();
    await join(t, "alice@example.com");
    await join(t, "bob@example.com");
    await join(t, "second@example.com");
    await send(t, userEvent("user.created", ALICE, primary("Alice@Example.COM", verified)));

    await send(t, deletedEvent(ALICE));

    // Gone in the same transaction, before any scheduled step runs.
    expect(await waitlist(t)).toEqual(["bob@example.com", "second@example.com"]);
    const [tombstone] = await listUsers(t);
    expect(tombstone.deletedAt).toBeTypeOf("number");
    expect(tombstone).not.toHaveProperty("email");
    expect(tombstone).not.toHaveProperty("emailVerified");
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs.length).toBeGreaterThan(0);
    expect(JSON.stringify(jobs).toLowerCase()).not.toContain("alice@example.com");

    // Whoever joins with the address later is not affected by a repeated event.
    await join(t, "alice@example.com");
    await send(t, deletedEvent(ALICE));
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await waitlist(t)).toEqual(["alice@example.com", "bob@example.com", "second@example.com"]);
  });

  test.each([
    ["unverified", { status: "unverified" }],
    ["expired", { status: "expired" }],
    ["null", null],
    ["missing", undefined],
  ])("an address whose verification is %s is not matched", async (_, verification) => {
    const t = setup();
    await join(t, "alice@example.com");
    await join(t, "second@example.com");
    await send(t, userEvent("user.created", ALICE, primary("alice@example.com", verification)));

    await send(t, deletedEvent(ALICE));
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await waitlist(t)).toEqual(["alice@example.com", "second@example.com"]);
  });

  test("a row that names another account goes with the owner of the address", async () => {
    const t = setup();
    await join(t, "alice@example.com", BOB);
    await join(t, "bob@example.com", BOB);
    await send(t, userEvent("user.created", ALICE, primary("alice@example.com", verified)));

    await send(t, deletedEvent(ALICE));

    expect(await waitlist(t)).toEqual(["bob@example.com"]);
  });

  test.each([
    ["verified", verified, ["alice@example.com"]],
    ["unverified", { status: "unverified" }, ["alice@example.com", "new@example.com"]],
  ])("after a change to a new, %s address the old one is not matched", async (_, verification, left) => {
    const t = setup();
    await join(t, "alice@example.com");
    await join(t, "new@example.com");
    await send(t, userEvent("user.created", ALICE, primary("alice@example.com", verified)));
    await send(
      t,
      userEvent("user.updated", ALICE, { ...primary("new@example.com", verification), updated_at: 2_000 }),
    );

    await send(t, deletedEvent(ALICE));

    expect(await waitlist(t)).toEqual(left);
  });

  test("a row from ensureCurrent learns the status from the late sign-up event", async () => {
    const t = setup();
    await join(t, "alice@example.com");
    const asAlice = t.withIdentity({ subject: ALICE, email: "alice@example.com", emailVerified: true });
    await asAlice.mutation(api.users.ensureCurrent, {});
    // The status comes from the webhook.
    expect((await listUsers(t))[0].emailVerified).toBeUndefined();

    // Older than the row, and about another address: nothing is learned.
    await send(t, userEvent("user.created", ALICE, primary("old@example.com", verified)));
    expect((await listUsers(t))[0]).toMatchObject({ email: "alice@example.com" });
    expect((await listUsers(t))[0].emailVerified).toBeUndefined();

    await send(t, userEvent("user.created", ALICE, primary("alice@example.com", verified)));
    await send(t, deletedEvent(ALICE));
    expect(await waitlist(t)).toEqual([]);
  });

  test("a signed-in sign-up is removed for an account stored before the status was recorded", async () => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
    const t = setup();
    await t.run((ctx) =>
      ctx.db.insert("users", { clerkUserId: ALICE, email: "alice@example.com", updatedAt: 0 }),
    );
    await join(t, "bob@example.com", BOB);
    await t.mutation(api.waitlist.join, { internalKey: "ik", email: "alice@example.com", userId: ALICE });

    await send(t, deletedEvent(ALICE));
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await waitlist(t)).toEqual(["bob@example.com"]);
  });

  test("a row stored before the status was recorded is not matched", async () => {
    const t = setup();
    await join(t, "alice@example.com");
    await t.run((ctx) =>
      ctx.db.insert("users", { clerkUserId: ALICE, email: "alice@example.com", updatedAt: 0 }),
    );

    await send(t, deletedEvent(ALICE));

    expect(await waitlist(t)).toEqual(["alice@example.com"]);
  });
});
