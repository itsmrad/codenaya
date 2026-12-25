// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { currentUsage } from "../src/features/billing/credits";
const modules = import.meta.glob("./**/*.ts");
const setup = () => convexTest(schema, modules);
const ik = "test-key";
beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", ik));
afterEach(() => vi.unstubAllEnvs());
async function seed(t: ReturnType<typeof setup>, used = 0, mode: "swarm" | "plan" = "swarm") {
  return t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "owner", updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    const messageId = await ctx.db.insert("messages", { projectId, conversationId, role: "assistant", content: "", status: "processing", mode,
      runModel: { modelId: "model", label: "Model" } });
    const account = await ctx.db.query("creditAccounts").withIndex("by_userId", q => q.eq("userId", "owner")).unique();
    if (!account) await ctx.db.insert("creditAccounts", { userId: "owner", plan: "free", ...currentUsage(null, Date.now()), periodUsed: used });
    return { internalKey: ik, projectId, conversationId, messageId, runId: "run-1" };
  });
}
test.each([19, 20])("admits only at the 20-credit floor: %s left", async left => {
  const t = setup(); const args = await seed(t, 20 - left);
  expect((await t.mutation(api.credits.claimExecution, args)).allowed).toBe(left === 20);
});
test("serializes concurrent cross-project admissions, replays only the winning execution", async () => {
  const t = setup(); const first = await seed(t); const second = { ...await seed(t), runId: "run-2" };
  const results = await Promise.all([t.mutation(api.credits.claimExecution, first), t.mutation(api.credits.claimExecution, second)]);
  expect(results.filter(r => r.allowed)).toHaveLength(1);
  const winner = results[0].allowed ? first : second;
  await t.mutation(api.credits.recordRunUsage, { internalKey: ik, messageId: winner.messageId, source: "platform", inputTokens: 10, outputTokens: 10, costUsd: 1 });
  expect(await t.mutation(api.credits.claimExecution, winner)).toMatchObject({ allowed: true, limit: null });
  expect(await t.mutation(api.credits.claimExecution, { ...winner, runId: "duplicate" })).toMatchObject({ allowed: false });
  await t.mutation(api.system.updateMessageStatus, { internalKey: ik, messageId: winner.messageId, status: "cancelled" });
  expect((await t.mutation(api.credits.claimExecution, winner)).allowed).toBe(false);
});
test("terminal pointers can be replaced; project and conversation mismatches cannot borrow admission", async () => {
  const t = setup(); const first = await seed(t); const second = await seed(t);
  await t.mutation(api.credits.claimExecution, first);
  expect((await t.mutation(api.credits.claimExecution, { ...first, projectId: second.projectId })).allowed).toBe(false);
  expect((await t.mutation(api.credits.claimExecution, { ...first, conversationId: second.conversationId })).allowed).toBe(false);
  await t.mutation(api.system.updateMessageStatus, { internalKey: ik, messageId: first.messageId, status: "completed" });
  expect((await t.mutation(api.credits.claimExecution, second)).allowed).toBe(true);
});
test("a queued ordinary run at zero is refused, an already-started legacy swarm continues", async () => {
  const t = setup(); const ordinary = await seed(t, 20, "plan");
  expect(await t.mutation(api.credits.claimExecution, ordinary)).toMatchObject({ allowed: false, reason: expect.stringContaining("Your credits are used up.") });
  const swarm = await seed(t);
  expect((await t.mutation(api.credits.claimExecution, swarm)).allowed).toBe(false);
  expect(await t.mutation(api.credits.claimExecution, { ...swarm, legacyStarted: true })).toMatchObject({ allowed: true, limit: null });
});
test("late workers inherit admission at zero, and cancellation or foreign tasks revoke it", async () => {
  const t = setup(); const args = await seed(t);
  await t.mutation(api.credits.claimExecution, args);
  await t.mutation(api.credits.recordRunUsage, { internalKey: ik, messageId: args.messageId, source: "platform", inputTokens: 10, outputTokens: 10, costUsd: 1 });
  const [agentTaskId] = await t.mutation(api.agentTasks.createTasks, { internalKey: ik, messageId: args.messageId, projectId: args.projectId,
    tasks: [{ taskId: "a", title: "A", brief: "A", role: "worker", ownedPaths: ["src/a.ts"], modelId: "model", model: "Model" }] });
  const worker = { internalKey: ik, messageId: args.messageId, projectId: args.projectId, agentTaskId, runId: "worker-1" };
  expect(await t.mutation(api.credits.workerAdmission, worker)).toMatchObject({ allowed: true, continuation: true });
  const foreign = await seed(t);
  expect((await t.mutation(api.credits.workerAdmission, { ...worker, messageId: foreign.messageId })).allowed).toBe(false);
  await t.mutation(api.system.updateMessageStatus, { internalKey: ik, messageId: args.messageId, status: "cancelled" });
  expect((await t.mutation(api.credits.workerAdmission, worker)).allowed).toBe(false);
  await expect(t.mutation(api.agentTasks.startTask, { internalKey: ik, parentMessageId: args.messageId, projectId: args.projectId, agentTaskId })).rejects.toThrow();
});
test("courtesy overage keeps full provider cost without paid-Free debt or replay rebilling", async () => {
  vi.stubEnv("CODENAYA_DEPLOYMENT", "development");
  const t = setup(); const args = await seed(t);
  await t.run(async ctx => {
    const account = await ctx.db.query("creditAccounts").withIndex("by_userId", q => q.eq("userId", "owner")).unique();
    await ctx.db.patch("creditAccounts", account!._id, { paidCreditsVersion: 1, paidCreditsMode: "test_mode" });
  });
  await t.mutation(api.credits.claimExecution, args);
  const record = (costUsd: number) => t.mutation(api.credits.recordRunUsage, { internalKey: ik, messageId: args.messageId, source: "platform", inputTokens: costUsd * 100, outputTokens: 10, costUsd });
  await record(1); await record(1); await record(2);
  await t.run(async ctx => {
    const account = await ctx.db.query("creditAccounts").withIndex("by_userId", q => q.eq("userId", "owner")).unique();
    expect(account?.creditDebt).toBe(0);
    expect(account?.periodUsed).toBe(20);
    const ledger = await ctx.db.query("creditLedger").withIndex("by_messageId_and_agentTaskId", q => q.eq("messageId", args.messageId)).unique();
    expect(ledger).toMatchObject({ credits: 20, costUsd: 2 });
  });
});
test("completed workers only replay for their bound execution under a live parent", async () => {
  const t = setup(); const args = await seed(t);
  await t.mutation(api.credits.claimExecution, args);
  const [agentTaskId] = await t.mutation(api.agentTasks.createTasks, { internalKey: ik, messageId: args.messageId, projectId: args.projectId,
    tasks: [{ taskId: "a", title: "A", brief: "A", role: "worker", ownedPaths: ["src/a.ts"], modelId: "model", model: "Model" }] });
  const worker = { internalKey: ik, messageId: args.messageId, projectId: args.projectId, agentTaskId, runId: "worker-1" };
  expect((await t.mutation(api.credits.workerAdmission, worker)).allowed).toBe(true);
  await t.mutation(api.agentTasks.finishTask, { internalKey: ik, agentTaskId, status: "done", summary: "Original result" });
  expect((await t.mutation(api.credits.workerAdmission, worker)).allowed).toBe(true);
  expect((await t.mutation(api.credits.workerAdmission, { ...worker, runId: "other" })).allowed).toBe(false);
});
test("a worker the user stopped may replay to its report, and no other execution starts", async () => {
  const t = setup(); const args = await seed(t);
  await t.mutation(api.credits.claimExecution, args);
  const tasks = ["a", "b"].map(taskId => ({ taskId, title: "A", brief: "A", role: "worker" as const, ownedPaths: ["src/a.ts"], modelId: "model", model: "Model" }));
  const [startedId, waitingId] = await t.mutation(api.agentTasks.createTasks, { internalKey: ik, messageId: args.messageId, projectId: args.projectId, tasks });
  const worker = { internalKey: ik, messageId: args.messageId, projectId: args.projectId, agentTaskId: startedId, runId: "worker-1" };
  expect((await t.mutation(api.credits.workerAdmission, worker)).allowed).toBe(true);
  for (const agentTaskId of [startedId, waitingId]) await t.withIdentity({ subject: "owner" }).mutation(api.agentTasks.stopTask, { agentTaskId });
  expect((await t.mutation(api.credits.workerAdmission, worker)).allowed).toBe(true);
  expect((await t.mutation(api.credits.workerAdmission, { ...worker, runId: "other" })).allowed).toBe(false);
  expect((await t.mutation(api.credits.workerAdmission, { ...worker, agentTaskId: waitingId })).allowed).toBe(false);
});
test("legacy Free courtesy caps charged credits while preserving cost, including repeated writes", async () => {
  const t = setup(); const args = await seed(t);
  await t.mutation(api.credits.claimExecution, args);
  for (const costUsd of [0.2, 0.2, 0.4]) await t.mutation(api.credits.recordRunUsage, { internalKey: ik, messageId: args.messageId, source: "platform", inputTokens: costUsd * 100, outputTokens: 1, costUsd });
  await t.run(async ctx => {
    const account = await ctx.db.query("creditAccounts").withIndex("by_userId", q => q.eq("userId", "owner")).unique();
    expect(account).toMatchObject({ periodUsed: 20, dayUsed: 20 });
    const ledger = await ctx.db.query("creditLedger").withIndex("by_messageId_and_agentTaskId", q => q.eq("messageId", args.messageId)).unique();
    expect(ledger).toMatchObject({ credits: 20, costUsd: 0.4 });
  });
});

test("a marked Free account's rollover debt refuses repeated fresh admissions", async () => {
  vi.stubEnv("CODENAYA_DEPLOYMENT", "development");
  const t = setup(); const args = await seed(t);
  await t.run(async ctx => {
    const account = await ctx.db.query("creditAccounts").withIndex("by_userId", q => q.eq("userId", "owner")).unique();
    await ctx.db.patch("creditAccounts", account!._id, { paidCreditsVersion: 1, paidCreditsMode: "test_mode", creditDebt: 500, freeMonthStartsAt: 0, freeUsed: 20 });
  });
  const availability = await t.mutation(api.billingEntitlement.getForServer, { internalKey: ik, userId: "owner", requireConsistentMode: true });
  expect(availability).toMatchObject({ platformAllowed: true, creditsLeft: 0, debt: 480 });
  for (const candidate of [args, await seed(t)]) expect((await t.mutation(api.credits.claimExecution, candidate)).allowed).toBe(false);
  await t.run(async ctx => {
    expect((await ctx.db.get("messages", args.messageId))?.creditAdmission).toBeUndefined();
    expect(await ctx.db.query("creditLedger").take(1)).toEqual([]);
  });
});
test.each(["foreign", "unknown", "half"])("credit authorization fails closed on %s paid markers without changing UI fallback", async kind => {
  if (kind !== "unknown") vi.stubEnv("CODENAYA_DEPLOYMENT", "development");
  else vi.stubEnv("CODENAYA_DEPLOYMENT", "");
  const t = setup(); const args = await seed(t);
  await t.run(async ctx => {
    const account = await ctx.db.query("creditAccounts").withIndex("by_userId", q => q.eq("userId", "owner")).unique();
    await ctx.db.patch("creditAccounts", account!._id, { paidCreditsVersion: 1, ...(kind === "half" ? {} : { paidCreditsMode: "live_mode" as const }), creditDebt: 500 });
  });
  expect(await t.mutation(api.billingEntitlement.getForServer, { internalKey: ik, userId: "owner" })).toMatchObject({ platformAllowed: true, creditsLeft: 20 });
  expect(await t.mutation(api.billingEntitlement.getForServer, { internalKey: ik, userId: "owner", requireConsistentMode: true })).toMatchObject({ platformAllowed: false, creditsLeft: 0 });
  expect((await t.mutation(api.credits.claimExecution, args)).allowed).toBe(false);
});
test("a hold rejects fresh platform execution", async () => {
  const t = setup(); const args = await seed(t);
  await t.run(async ctx => {
    await ctx.db.insert("users", { clerkUserId: "owner", updatedAt: 1 });
    await ctx.db.insert("billingCustomers", { mode: "test_mode", userId: "owner", ownerTokenIdentifier: "synthetic|owner", creationState: "ready", generation: 0, inputRevision: 0, unresolvedReceipts: 0, hold: true });
  });
  expect((await t.mutation(api.credits.claimExecution, args)).allowed).toBe(false);

});
test.each(["processing", "completed", "cancelled"] as const)("old terminal worker result stays read-only with a %s parent", async status => {
  const t = setup(); const args = await seed(t);
  const [agentTaskId] = await t.mutation(api.agentTasks.createTasks, { internalKey: ik, messageId: args.messageId, projectId: args.projectId,
    tasks: [{ taskId: "a", title: "A", brief: "A", role: "worker", ownedPaths: ["src/a.ts"], modelId: "model", model: "Model" }] });
  await t.mutation(api.agentTasks.finishTask, { internalKey: ik, agentTaskId, status: "done", summary: "Original", selfCheck: "scoped-ok" });
  await t.run(ctx => ctx.db.patch("messages", args.messageId, { status }));
  const worker = { internalKey: ik, messageId: args.messageId, projectId: args.projectId, agentTaskId, runId: "old-worker" };
  expect(await t.mutation(api.credits.workerAdmission, { ...worker, legacyStarted: true })).toMatchObject({ allowed: false, legacyResult: { summary: "Original", selfCheck: "scoped-ok" } });
  const fresh = await t.mutation(api.credits.workerAdmission, worker);
  expect(fresh.allowed).toBe(false); expect(fresh.legacyResult).toBeUndefined();
  await t.run(async ctx => { expect((await ctx.db.get("agentTasks", agentTaskId))?.workerRunId).toBeUndefined(); });
});
test("retained paid lots fund a marked Free swarm even when legacy monthly counters are exhausted", async () => {
  vi.stubEnv("CODENAYA_DEPLOYMENT", "development");
  const t = setup(); const args = await seed(t, 2000);
  await t.run(async ctx => {
    const account = await ctx.db.query("creditAccounts").withIndex("by_userId", q => q.eq("userId", "owner")).unique();
    await ctx.db.patch("creditAccounts", account!._id, { paidCreditsVersion: 1, paidCreditsMode: "test_mode", freeMonthStartsAt: currentUsage(null, Date.now()).periodStartsAt, freeUsed: 20 });
    await ctx.db.insert("users", { clerkUserId: "owner", updatedAt: 1 });
    const customerRef = await ctx.db.insert("billingCustomers", { mode: "test_mode", userId: "owner", ownerTokenIdentifier: "synthetic|owner", creationState: "ready", generation: 0, inputRevision: 0, unresolvedReceipts: 0 });
    const { insertGrant } = await import("./billingGrants");
    await insertGrant(ctx, { mode: "test_mode", sourceKey: "retained", customerRef, kind: "top_up", quantity: 25, expiresAt: Date.now() + 86400000 });
  });
  expect((await t.mutation(api.credits.claimExecution, args)).allowed).toBe(true);
  await t.mutation(api.credits.recordRunUsage, { internalKey: ik, messageId: args.messageId, source: "platform", inputTokens: 100, outputTokens: 100, costUsd: 1 });
  expect(await t.mutation(api.billingEntitlement.getForServer, { internalKey: ik, userId: "owner", requireConsistentMode: true })).toMatchObject({ creditsLeft: 0, debt: 0 });
  await t.run(async ctx => {
    const ledger = await ctx.db.query("creditLedger").withIndex("by_messageId_and_agentTaskId", q => q.eq("messageId", args.messageId)).unique();
    expect(ledger).toMatchObject({ credits: 25, costUsd: 1 });
  });
});

/** A bot's run (ADR 0017), with `left` credits on its owner's account. */
async function seedBot(t: ReturnType<typeof setup>, { left = 20, reservedCredits = 5, status = "running" as "running" | "stopped" } = {}) {
  const { runId, ...args } = await seed(t, 20 - left);
  const ids = await t.run(async (ctx) => {
    await ctx.db.patch("messages", args.messageId, { mode: undefined });
    const botId = await ctx.db.insert("bots", {
      projectId: args.projectId, ownerId: "owner", name: "Tidy", instructions: "Tidy up", model: { modelId: "model" }, toolNames: [],
      skillKeys: [], connectionIds: [], creditsPerRun: 5, creditsPerDay: 50, enabled: true, consecutiveFailures: 0, updatedAt: 1,
    });
    await ctx.db.patch("conversations", args.conversationId, { botId });
    const botRunId = await ctx.db.insert("botRuns", {
      botId, botName: "Tidy", projectId: args.projectId, ownerId: "owner", dedupeKey: "k", depth: 0, status, reservedCredits,
      conversationId: args.conversationId, messageId: args.messageId,
    });
    return { botId, botRunId };
  });
  return { args: { ...args, runId }, ...ids };
}
const claim = (t: ReturnType<typeof setup>, args: Awaited<ReturnType<typeof seed>> & { legacyStarted?: boolean }) => t.mutation(api.credits.claimExecution, args);

test.each([[20, 5, 5], [3, 5, 3], [5, 5, 5]])("with %i credits left, a bot's run limited to %i gets %i", async (left, reservedCredits, limit) => {
  const t = setup(); const { args } = await seedBot(t, { left, reservedCredits });
  expect(await claim(t, args)).toMatchObject({ allowed: true, limit });
});
test("a user's run gets the whole balance, as before bots", async () => {
  const t = setup(); const args = await seed(t, 8);
  await t.run((ctx) => ctx.db.patch("messages", args.messageId, { mode: undefined }));
  expect(await claim(t, args)).toEqual({ allowed: true, limit: 12, runModel: { modelId: "model", label: "Model" } });
  expect((await t.run((ctx) => ctx.db.get("messages", args.messageId)))?.creditAdmission).toEqual({ runId: "run-1", limit: 12, swarm: false });
});
test("a bot's limit is the one it was admitted with, and a replay keeps it", async () => {
  const t = setup(); const { args, botId, botRunId } = await seedBot(t);
  await t.run((ctx) => ctx.db.patch("bots", botId, { creditsPerRun: 15 }));
  expect(await claim(t, args)).toMatchObject({ limit: 5 });
  await t.mutation(api.credits.recordRunUsage, { internalKey: ik, messageId: args.messageId, source: "platform", inputTokens: 1, outputTokens: 1, costUsd: 0.12 });
  await t.run((ctx) => ctx.db.patch("botRuns", botRunId, { reservedCredits: 9 }));
  expect(await claim(t, args)).toMatchObject({ allowed: true, limit: 5 });
  expect(await claim(t, { ...args, runId: "duplicate" })).toMatchObject({ allowed: false });
});
test("a message in a bot's conversation is refused without a running run of its own, on a replay too", async () => {
  const t = setup(); const { args, botRunId } = await seedBot(t);
  const refusal = { allowed: false, limit: null, reason: expect.stringContaining("running bot") };
  expect(await claim(t, args)).toMatchObject({ allowed: true });
  await t.run((ctx) => ctx.db.patch("botRuns", botRunId, { status: "stopped" }));
  expect(await claim(t, args)).toMatchObject(refusal);
  await t.run((ctx) => ctx.db.delete("botRuns", botRunId));
  expect(await claim(t, args)).toMatchObject(refusal);
  const stopped = await seedBot(t, { status: "stopped" });
  expect(await claim(t, stopped.args)).toMatchObject(refusal);
  expect(await claim(t, { ...stopped.args, legacyStarted: true })).toMatchObject(refusal);
});
test("a bot's swarm is refused", async () => {
  const t = setup(); const { args } = await seedBot(t);
  await t.run((ctx) => ctx.db.patch("messages", args.messageId, { mode: "swarm" }));
  expect(await claim(t, args)).toMatchObject({ allowed: false });
});
test("a bot on its owner's own key gets no credit limit", async () => {
  const t = setup(); const { args } = await seedBot(t, { left: 0 });
  await t.run(async (ctx) => {
    const keyId = await ctx.db.insert("aiProviderKeys", {
      userId: "owner", provider: "openrouter", label: "Mine", secretRef: "r", kekProvider: "local", kekKeyId: "k", wrappedDek: "d",
      ciphertext: "c", iv: "i", authTag: "a", maskedPreview: "…", status: "active", createdAt: 1, updatedAt: 1,
    });
    await ctx.db.patch("messages", args.messageId, { runModel: { keyId, modelId: "model", label: "Mine" } });
  });
  expect(await claim(t, args)).toMatchObject({ allowed: true, limit: null });
});
