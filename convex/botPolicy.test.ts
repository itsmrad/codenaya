// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { READ_TOOLS } from "../src/features/bots/limits";
import { BOT_REFUSALS } from "../src/features/bots/refusals";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const KEY = "test-internal-key";
const ALICE = "user_alice";

/** A bot's run as it is just before the engine picks it up. */
const seed = async (
  change: { bot?: Partial<Doc<"bots">>; run?: Partial<Doc<"botRuns">>; message?: Partial<Doc<"messages">> } = {},
) => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 1 });
    const otherProjectId = await ctx.db.insert("projects", { name: "Other", ownerId: ALICE, updatedAt: 1 });
    const botId = await ctx.db.insert("bots", {
      projectId, ownerId: ALICE, name: "Tidy", instructions: "Tidy up", model: { modelId: "auto" },
      toolNames: ["readFiles"], skillKeys: ["builtin:x"], connectionIds: [], creditsPerRun: 5, creditsPerDay: 50,
      enabled: true, consecutiveFailures: 0, updatedAt: 1, ...change.bot,
    });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Tidy", updatedAt: 1, botId });
    const chatId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    const messageId = await ctx.db.insert("messages", {
      conversationId, projectId, role: "assistant", content: "", status: "processing", ...change.message,
    });
    const runId = await ctx.db.insert("botRuns", {
      botId, botName: "Tidy", projectId, ownerId: ALICE, dedupeKey: "k", depth: 0, status: "running",
      reservedCredits: 5, conversationId, messageId, ...change.run,
    });
    return { projectId, otherProjectId, botId, conversationId, chatId, messageId, runId };
  });
  const { projectId, conversationId, messageId } = ids;
  const read = (args: Partial<{ projectId: typeof projectId; conversationId: typeof conversationId; internalKey: string }> = {}) =>
    t.query(api.botPolicy.getForRun, { internalKey: KEY, messageId, conversationId, projectId, ...args });
  return { t, read, ...ids };
};

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", KEY);
  vi.stubEnv("BOTS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("getForRun", () => {
  test("returns the bot as it is now, not as it was at admission", async () => {
    const { t, read, botId } = await seed();
    await t.run((ctx) => ctx.db.patch("bots", botId, { toolNames: ["listFiles"] }));
    expect(await read()).toEqual({
      allowed: true,
      policy: { name: "Tidy", instructions: "Tidy up", toolNames: ["listFiles"], skillKeys: ["builtin:x"], connectionIds: [], reservedCredits: 5 },
    });
  });

  test("gives a bot's notes only to a bot that keeps them", async () => {
    const memoryOf = async (bot: Partial<Doc<"bots">>) => {
      const { read, messageId } = await seed({ bot });
      const answer = await read();
      return { messageId, memory: answer.allowed ? answer.policy.memory : "refused" };
    };
    expect((await memoryOf({ notes: "Seen a.ts" })).memory).toBeUndefined();
    const kept = await memoryOf({ notes: "Seen a.ts", toolNames: ["saveNotes"] });
    expect(kept.memory).toEqual({ messageId: kept.messageId, notes: "Seen a.ts" });
    expect((await memoryOf({ toolNames: ["saveNotes"] })).memory).toMatchObject({ notes: "" });
  });

  test("a look around gets every tool that reads and nothing else, with what the bot suggested before", async () => {
    const { t, read, botId, messageId } = await seed({
      bot: { toolNames: ["editFile", "saveNotes"], notes: "Seen a.ts", suggestions: [{ text: "Open" }, { text: "Closed", closed: true }] },
      run: { suggests: true, trigger: "schedule" },
    });
    await t.run((ctx) => ctx.db.patch("bots", botId, { handoffBotIds: [botId] }));
    expect(await read()).toEqual({
      allowed: true,
      policy: {
        name: "Tidy", instructions: "Tidy up", toolNames: [...READ_TOOLS], skillKeys: ["builtin:x"], connectionIds: [],
        reservedCredits: 5, suggest: { messageId, open: ["Open"], closed: ["Closed"] },
      },
    });
    const call = { internalKey: KEY, messageId };
    expect(await t.mutation(api.bots.saveNotes, { ...call, notes: "New" })).toContain("looks around");
    expect(await t.mutation(api.botHandoffs.request, { ...call, botId, brief: "Go on" })).toContain("isn't one of the bots");
  });

  test("a trial only gets the picked tools that read, and can't save or hand on by itself", async () => {
    const { t, read, botId, messageId, projectId } = await seed({
      bot: { toolNames: ["readFiles", "editFile", "deleteFiles", "saveNotes"], notes: "Seen a.ts" },
      run: { trial: true },
    });
    await t.run(async (ctx) => {
      const userConnectionId = await ctx.db.insert("userConnections", {
        userId: ALICE, providerId: "p", label: "L", authMode: "none", serverUrl: "https://example.com", status: "active",
        credentialRef: "r", kekProvider: "local", kekKeyId: "k", wrappedDek: "d", ciphertext: "c", iv: "i", authTag: "a", maskedPreview: "…",
        scopes: [], createdAt: 1, updatedAt: 1,
      });
      const connectionId = await ctx.db.insert("projectConnections", {
        projectId, userConnectionId, ownerId: ALICE, enabled: true, readOnly: true, providerScope: {}, writeApproved: false,
        createdAt: 1, updatedAt: 1,
      });
      await ctx.db.patch("bots", botId, { handoffBotIds: [botId], connectionIds: [connectionId] });
    });
    expect(await read()).toEqual({
      allowed: true,
      policy: {
        name: "Tidy", instructions: "Tidy up", toolNames: ["readFiles"], skillKeys: ["builtin:x"], connectionIds: [],
        reservedCredits: 5, trial: true,
      },
    });
    const call = { internalKey: KEY, messageId };
    expect(await t.mutation(api.bots.saveNotes, { ...call, notes: "New" })).toContain("trial");
    expect(await t.mutation(api.botHandoffs.request, { ...call, botId, brief: "Go on" })).toContain("isn't one of the bots");
  });

  test("refuses when bots are off, the bot is off, or the message asks for a swarm", async () => {
    expect(await (await seed({ bot: { enabled: false } })).read()).toEqual({ allowed: false, reason: BOT_REFUSALS.bot_disabled });
    expect(await (await seed({ message: { mode: "swarm" } })).read()).toMatchObject({ allowed: false, reason: expect.any(String) });
    vi.stubEnv("BOTS_ENABLED", "");
    expect(await (await seed()).read()).toEqual({ allowed: false, reason: BOT_REFUSALS.bots_off });
  });

  test("refuses a message with no running run of this bot, project and conversation", async () => {
    const refused = { allowed: false, reason: expect.any(String) };
    expect(await (await seed({ run: { status: "stopped" } })).read()).toEqual({ allowed: false, reason: "This run was stopped." });
    expect(await (await seed({ run: { messageId: undefined } })).read()).toMatchObject(refused);
    const { t, read, otherProjectId, chatId, botId } = await seed();
    expect(await read({ projectId: otherProjectId })).toMatchObject(refused);
    expect(await read({ conversationId: chatId })).toMatchObject(refused);
    await t.run((ctx) => ctx.db.delete("bots", botId));
    expect(await read()).toMatchObject(refused);
  });

  test("has no reason to write when the message is over", async () => {
    expect(await (await seed({ message: { status: "cancelled" } })).read()).toEqual({ allowed: false });
    expect(await (await seed({ message: { status: "completed" } })).read()).toEqual({ allowed: false });
  });
});

test("listRunning names only the project's running runs", async () => {
  const { t, projectId, otherProjectId, runId } = await seed();
  const list = (id: typeof projectId) => t.query(api.botPolicy.listRunning, { internalKey: KEY, projectId: id });
  expect(await list(projectId)).toEqual([runId]);
  expect(await list(otherProjectId)).toEqual([]);
  await t.run((ctx) => ctx.db.patch("botRuns", runId, { status: "completed" }));
  expect(await list(projectId)).toEqual([]);
});

test("both reads need the internal key", async () => {
  const { t, read, projectId } = await seed();
  await expect(read({ internalKey: "wrong" })).rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
  await expect(t.query(api.botPolicy.listRunning, { internalKey: "wrong", projectId }))
    .rejects.toMatchObject({ data: { code: "UNAUTHENTICATED" } });
});
