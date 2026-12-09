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
  expect(await t.mutation(api.credits.claimExecution, ordinary)).toMatchObject({ allowed: false, reason: expect.any(String) });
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
