// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { LOST_RUN_MS } from "../src/features/conversations/agent-steps";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const START = new Date("2026-10-07T12:00:00Z").getTime();
const MINUTE = 60_000;
const WAIT = 15 * MINUTE;

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** A run of Alice's that is going, in a project with one connected service. */
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "user_alice", updatedAt: START });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: START });
    const message = { conversationId, projectId, role: "assistant" as const, content: "", status: "processing" as const };
    const userConnectionId = await ctx.db.insert("userConnections", {
      userId: "user_alice", providerId: "supabase", label: "Supabase", authMode: "api_key",
      serverUrl: "https://example.com/mcp", status: "active", credentialRef: "ref",
      kekProvider: "local", kekKeyId: "k", wrappedDek: "d", ciphertext: "c", iv: "i", authTag: "a",
      maskedPreview: "****", scopes: [], createdAt: START, updatedAt: START,
    });
    const projectConnectionId = await ctx.db.insert("projectConnections", {
      projectId, userConnectionId, ownerId: "user_alice", enabled: true, readOnly: false,
      providerScope: {}, writeApproved: true, createdAt: START, updatedAt: START,
    });
    return {
      projectId,
      projectConnectionId,
      messageId: await ctx.db.insert("messages", message),
      otherMessageId: await ctx.db.insert("messages", message),
    };
  });
  const alice = t.withIdentity({ subject: "user_alice" });
  return {
    t,
    ...ids,
    ask: (call = "one", messageId: Id<"messages"> = ids.messageId) =>
      t.mutation(api.system.createMcpApproval, {
        internalKey, projectId: ids.projectId, projectConnectionId: ids.projectConnectionId, messageId,
        providerId: "supabase", toolName: "apply_migration", argsPreview: "{}",
        expiresAt: Date.now() + WAIT, mcpInvocationId: `${messageId}#${call}`,
      }),
    answer: (id: Id<"mcpApprovals">, decision: "approved" | "denied" = "approved") =>
      alice.mutation(api.integrations.resolveApproval, { id, decision }),
    claim: (approvalId: Id<"mcpApprovals">) => t.mutation(api.system.claimMcpApproval, { internalKey, approvalId }),
    stop: () => t.mutation(api.system.updateMessageStatus, { internalKey, messageId: ids.messageId, status: "cancelled" }),
    waiting: async () => (await alice.query(api.integrations.listOwnPendingApprovals, {})).map((row) => row._id),
    get: (id: Id<"mcpApprovals">) => t.run((ctx) => ctx.db.get("mcpApprovals", id)),
    patch: (id: Id<"mcpApprovals">, fields: Partial<Doc<"mcpApprovals">>) =>
      t.run((ctx) => ctx.db.patch("mcpApprovals", id, fields)),
  };
}

describe("approval cards close when a run ends", () => {
  type Setup = Awaited<ReturnType<typeof setup>>;
  const reply = ({ t, messageId }: Setup, outcome?: "error") =>
    t.mutation(api.system.updateMessageContent, { internalKey, messageId, content: "Reply", ...(outcome ? { outcome } : {}) });

  test.each<{ name: string; end: (s: Setup) => Promise<unknown> }>([
    { name: "stopped", end: (s) => s.stop() },
    { name: "completed", end: (s) => reply(s) },
    { name: "failed", end: (s) => reply(s, "error") },
    {
      name: "lost",
      end: (s) => {
        vi.setSystemTime(START + LOST_RUN_MS + MINUTE);
        return s.t.mutation(internal.maintenance.failLostMessageRuns, {});
      },
    },
  ])("$name", async ({ end }) => {
    const s = await setup();
    const id = await s.ask();
    expect(await s.waiting()).toEqual([id]);

    await end(s);

    expect(await s.waiting()).toEqual([]);
    expect(await s.get(id)).toMatchObject({ status: "expired", resolvedAt: Date.now() });
  });

  test("only that run's, and its earlier answers stay as they are", async () => {
    const s = await setup();
    const denied = await s.ask("denied");
    await s.answer(denied, "denied");
    const approved = await s.ask("approved");
    await s.answer(approved);
    const other = await s.ask("other", s.otherMessageId);

    await s.stop();

    expect(await s.get(denied)).toMatchObject({ status: "denied" });
    expect(await s.get(approved)).toMatchObject({ status: "approved" });
    expect(await s.waiting()).toEqual([other]);
    // The other run goes on as before.
    await s.answer(other);
    expect(await s.claim(other)).toBe(true);
  });

  test("a run with many approvals still ends, and closes the one it waits for", async () => {
    const s = await setup();
    const first = await s.ask("0");
    for (let i = 1; i < 60; i++) await s.patch(await s.ask(String(i)), { status: "denied" });
    const last = await s.ask("last");

    await s.stop();

    expect(await s.t.run((ctx) => ctx.db.get("messages", s.messageId))).toMatchObject({ status: "cancelled" });
    expect(await s.get(last)).toMatchObject({ status: "expired" });
    // Past the newest ones the row stays, but it can't be approved or claimed.
    expect(await s.get(first)).toMatchObject({ status: "pending" });
    await expect(s.answer(first)).resolves.toBe("expired");
    expect(await s.claim(first)).toBe(false);
  });
});

describe("an approved call runs only while its run is going", () => {
  test("Stop before the answer: the answer reports expired and the call stays put", async () => {
    const s = await setup();
    const id = await s.ask();
    await s.stop();

    await expect(s.answer(id)).resolves.toBe("expired");
    expect(await s.claim(id)).toBe(false);
  });

  test("Stop between the answer and the claim: no call", async () => {
    const s = await setup();
    const id = await s.ask();
    await s.answer(id);
    await s.stop();

    expect(await s.claim(id)).toBe(false);
    expect(await s.get(id)).not.toHaveProperty("consumedAt");
  });

  test("Stop after the claim: the call went out once and its record stays", async () => {
    const s = await setup();
    const id = await s.ask();
    await s.answer(id);
    expect(await s.claim(id)).toBe(true);
    await s.stop();

    expect(await s.get(id)).toMatchObject({ status: "approved", consumedAt: START });
    expect(await s.claim(id)).toBe(false);
  });

  test("a claim works once", async () => {
    const s = await setup();
    const id = await s.ask();
    expect(await s.claim(id)).toBe(false);
    await s.answer(id);
    expect(await s.claim(id)).toBe(true);
    expect(await s.claim(id)).toBe(false);
  });

  test("a denied or lapsed approval can't be claimed", async () => {
    const s = await setup();
    const denied = await s.ask("denied");
    await s.answer(denied, "denied");
    expect(await s.claim(denied)).toBe(false);

    const lapsed = await s.ask("lapsed");
    vi.setSystemTime(START + WAIT);
    await expect(s.answer(lapsed)).resolves.toBe("expired");
    expect(await s.claim(lapsed)).toBe(false);
  });

  test("an answer for a run that ended without closing its card reports expired", async () => {
    const s = await setup();
    const id = await s.ask();
    await s.stop();
    // As left by a run that ended before cards were closed with it.
    await s.patch(id, { status: "pending" });

    await expect(s.answer(id)).resolves.toBe("expired");
    expect(await s.get(id)).toMatchObject({ status: "expired" });
  });

  test("an ended run asks nothing new, but a repeated step finds its own row", async () => {
    const s = await setup();
    const id = await s.ask();
    await s.stop();

    expect(await s.ask()).toBe(id);
    await expect(s.ask("two")).rejects.toMatchObject({ data: { code: "CONFLICT" } });
    expect(await s.waiting()).toEqual([]);
  });
});

test("a run that waits for two approvals in a row is not taken for lost", async () => {
  const s = await setup();
  const sweep = () => s.t.mutation(internal.maintenance.failLostMessageRuns, {});
  // The other run is not part of this.
  await s.t.run((ctx) => ctx.db.delete("messages", s.otherMessageId));
  await s.ask("one");

  vi.setSystemTime(START + WAIT);
  const second = await s.ask("two");
  vi.setSystemTime(START + LOST_RUN_MS + MINUTE);
  expect(await sweep()).toEqual({ scanned: 1, failed: 0 });

  vi.setSystemTime(START + 2 * WAIT - MINUTE);
  expect(await sweep()).toEqual({ scanned: 1, failed: 0 });
  await s.answer(second);
  expect(await s.claim(second)).toBe(true);

  // Without a sign of life after that, it is lost as before.
  vi.setSystemTime(START + WAIT + LOST_RUN_MS);
  expect(await sweep()).toEqual({ scanned: 1, failed: 1 });
});
