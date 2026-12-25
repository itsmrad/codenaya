import { v, type Infer } from "convex/values";

import {
  CHARS_PER_TOKEN, creditsForCost, currentUsage, MIN_SWARM_CREDITS, type TokenUsage,
  platformCreditRefusal, SWARM_CREDIT_MESSAGE, PLATFORM_UNAVAILABLE_MESSAGE,
} from "../src/features/billing/credits";
import { currentFreeAllocation, freeRemaining } from "../src/features/billing/free-allocation";
import { isInPaidPeriod } from "../src/features/billing/grants";
import { LEAD_CREDITS_REFUSAL } from "../src/features/conversations/lead-chat";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx, mutation, query } from "./_generated/server";
import { verifyAuth } from "./auth";
import { readAccountEntitlement } from "./billingEntitlement";
import { readPeriodLots, spendPaidCredits } from "./billingGrants";
import { runOfMessage } from "./botRunEnd";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { readLiveText } from "./messageSteps";
import { addModelSpend } from "./modelSpend";
import { openModelCallValidator, planIdValidator, runSourceValidator, runModelValidator, messageStepValidator } from "./schema";
import { MAX_SWARM_AGENTS } from "./swarm";

/**
 * Credit metering (ADR 0011). The send routes read the account to refuse a
 * platform run that has no credits left; the agent run records its usage after
 * every inference. Both hold the internal key. The rules live in
 * `features/billing/credits.ts`.
 */

const accountFor = (ctx: QueryCtx, userId: string) =>
  ctx.db
    .query("creditAccounts")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .unique();

const accountValidator = v.object({
  plan: planIdValidator,
  periodStartsAt: v.number(),
  periodUsed: v.number(),
  dayStartsAt: v.number(),
  dayUsed: v.number(),
});

const accountView = (account: Doc<"creditAccounts"> | null) =>
  account && {
    plan: account.plan,
    periodStartsAt: account.periodStartsAt,
    periodUsed: account.periodUsed,
    dayStartsAt: account.dayStartsAt,
    dayUsed: account.dayUsed,
  };

/**
 * The caller's account as stored, or null before their first metered run. The
 * client applies `creditStanding` with its own clock: a query can't read one.
 */
export const getMine = query({
  args: {},
  returns: v.union(accountValidator, v.null()),
  handler: async (ctx) => {
    const identity = await verifyAuth(ctx);
    return accountView(await accountFor(ctx, identity.subject));
  },
});

/**
 * Credits `userId` was charged for one run so far: its own row plus one per
 * swarm worker. Null when nothing was recorded for them, e.g. another user's run.
 */
export async function creditsOfRun(ctx: QueryCtx, messageId: Id<"messages">, userId: string) {
  const rows = await ctx.db
    .query("creditLedger")
    .withIndex("by_messageId_and_agentTaskId", (q) => q.eq("messageId", messageId))
    .take(MAX_SWARM_AGENTS + 1);
  // The row's userId is the project owner, so this is the ownership check.
  const owned = rows.filter((row) => row.userId === userId);
  return owned.length === 0 ? null : owned.reduce((sum, row) => sum + row.credits, 0);
}

/** What the runs a lead chat starts may still use together. None once it was deleted. */
export async function leadCreditsLeft(ctx: QueryCtx, leadId: Id<"conversations">) {
  const lead = (await ctx.db.get("conversations", leadId))?.lead;
  return lead ? Math.max(0, lead.maxCredits - lead.creditsUsed) : 0;
}

/** Counts what a run the lead started has used, as it ends and after its charge. */
export async function countLeadCredits(ctx: MutationCtx, { _id, projectId, leadId }: Doc<"messages">) {
  const lead = leadId && (await ctx.db.get("conversations", leadId))?.lead;
  const project = lead && (await ctx.db.get("projects", projectId));
  const used = project && (await creditsOfRun(ctx, _id, project.ownerId));
  if (lead && used) await ctx.db.patch("conversations", leadId, { lead: { ...lead, creditsUsed: lead.creditsUsed + used } });
}

/** `creditsOfRun` for the caller (#526). */
export const getRunCredits = query({
  args: { messageId: v.id("messages") },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, { messageId }) => {
    const identity = await verifyAuth(ctx);
    return await creditsOfRun(ctx, messageId, identity.subject);
  },
});

/** What a run was charged so far, its helpers included, for the project's limit per run. */
export const runCreditsForServer = query({
  args: { internalKey: v.string(), messageId: v.id("messages") },
  returns: v.number(),
  handler: async (ctx, { internalKey, messageId }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    const project = message && (await ctx.db.get("projects", message.projectId));
    return project ? ((await creditsOfRun(ctx, messageId, project.ownerId)) ?? 0) : 0;
  },
});

/** `userId`'s account, for the send routes' credit check. */
export const getForServer = query({
  args: { internalKey: v.string(), userId: v.string() },
  returns: v.union(accountValidator, v.null()),
  handler: async (ctx, { internalKey, userId }) => {
    validateInternalKey(internalKey);
    return accountView(await accountFor(ctx, userId));
  },
});

/** Adds `credits` to the user's month and day, resetting a period that has ended. */
export async function chargeAccount(ctx: MutationCtx, userId: string, credits: number, now: number) {
  const account = await accountFor(ctx, userId);
  const usage = currentUsage(account, now);
  const next = { ...usage, periodUsed: usage.periodUsed + credits, dayUsed: usage.dayUsed + credits };
  if (account) {
    // Billing-enabled accounts (ADR 0016: version and mode set) also spend paid lots in this same transaction.
    const { paidCreditsVersion, paidCreditsMode } = account;
    const billing =
      paidCreditsVersion === undefined || paidCreditsMode === undefined
        ? {}
        : await chargePaidCredits(ctx, account, paidCreditsMode, credits, now);
    await ctx.db.patch("creditAccounts", account._id, { ...next, ...billing });
  } else {
    const user = await ctx.db.query("users").withIndex("by_clerkUserId", q => q.eq("clerkUserId", userId)).unique();
    // Only a tombstone skips: a user whose Clerk mirror is missing still reads as full Free, so they must be metered.
    if (user?.deletedAt !== undefined) return;
    await ctx.db.insert("creditAccounts", { userId, plan: "free", ...next });
  }
}

/**
 * A billing-enabled account's fields after a charge. In a paid period the
 * charge goes to paid lots. On Free it spends the month's Free allocation
 * first (whose first touch pays off debt once), then retained lots. What
 * neither covers becomes debt.
 */
async function chargePaidCredits(
  ctx: MutationCtx,
  account: Doc<"creditAccounts">,
  mode: Doc<"billingGrants">["mode"],
  credits: number,
  now: number,
) {
  const debt = account.creditDebt ?? 0;
  if (isInPaidPeriod(await readPeriodLots(ctx, account.userId, mode, now), now)) {
    return { creditDebt: debt + (await spendPaidCredits(ctx, account.userId, mode, credits, now)) };
  }
  const { allocation, debt: debtLeft } = currentFreeAllocation(account, debt, now);
  const fromFree = Math.min(credits, freeRemaining(allocation));
  const shortfall = await spendPaidCredits(ctx, account.userId, mode, credits - fromFree, now);
  return {
    creditDebt: debtLeft + shortfall,
    freeMonthStartsAt: allocation.monthStartsAt,
    freeUsed: allocation.used + fromFree,
    freeDebtOffset: allocation.debtOffset,
  };
}

const openCall = (ctx: QueryCtx, messageId: Id<"messages">, agentTaskId: Id<"agentTasks"> | undefined) =>
  ctx.db
    .query("openModelCalls")
    .withIndex("by_messageId_and_agentTaskId", (q) => q.eq("messageId", messageId).eq("agentTaskId", agentTaskId))
    .unique();

/**
 * Records an agent run's usage so far: the run's running totals, sent after
 * every inference so a cancelled or failed run is still charged for what it
 * used. Each total only grows (the row keeps the larger of old and new), so a
 * retried or replayed step changes nothing. Only the credits the new totals
 * add are charged. The owner comes from the message's project, not the caller.
 */
export const recordRunUsage = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    agentTaskId: v.optional(v.id("agentTasks")),
    // The model that actually ran, when it differs from the one the row names
    // (a swarm worker falls back to its run's model).
    modelId: v.optional(v.string()),
    model: v.optional(v.string()),
    source: runSourceValidator,
    // Whether these totals hold the open call's usage; the title's record doesn't.
    endsCall: v.optional(v.boolean()),
    /** These are the chat title's totals, made beside the run. Counted once, on the run's row. */
    part: v.optional(v.literal("title")),
    inputTokens: v.number(),
    outputTokens: v.number(),
    // Parts of inputTokens; optional so an older caller still validates.
    cacheReadTokens: v.optional(v.number()),
    cacheWriteTokens: v.optional(v.number()),
    fullPriceCacheTokens: v.optional(v.number()),
    costUsd: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, messageId, agentTaskId, modelId: ranId, model: ranLabel, source, endsCall, part, ...totals }) => {
    validateInternalKey(internalKey);
    if (!Object.values(totals).every((n) => n === undefined || (Number.isFinite(n) && n >= 0))) {
      throw appError("INVALID_ARGUMENT", "Usage totals must be finite and not negative");
    }
    const message = await ctx.db.get("messages", messageId);
    const project = message && (await ctx.db.get("projects", message.projectId));
    // The project was deleted mid-run: nobody left to charge.
    if (!message || !project) return null;

    const task = agentTaskId === undefined ? null : await ctx.db.get("agentTasks", agentTaskId);
    if (agentTaskId !== undefined && (!task || task.messageId !== messageId || task.projectId !== message.projectId)) {
      throw appError("INVALID_ARGUMENT", "Task does not belong to this message");
    }
    if (endsCall) {
      const call = await openCall(ctx, messageId, agentTaskId);
      if (call) await ctx.db.delete("openModelCalls", call._id);
    }
    await addRunUsage(ctx, { message, project, task, source, modelId: ranId, model: ranLabel, part }, totals);
    return null;
  },
});

type Totals = TokenUsage & { costUsd: number };
/** Left out at 0, as on every Claude run. */
const cachedAtFullPrice = (tokens: number) => (tokens > 0 ? { fullPriceCacheTokens: tokens } : {});
const sumTotals = (a: Totals, b: Totals): Totals => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: (a.cacheReadTokens ?? 0) + (b.cacheReadTokens ?? 0),
  cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
  ...cachedAtFullPrice((a.fullPriceCacheTokens ?? 0) + (b.fullPriceCacheTokens ?? 0)),
  costUsd: a.costUsd + b.costUsd,
});

/** Raises a run's ledger row to `sent`, plus its title's usage, and charges what that adds. */
async function addRunUsage(
  ctx: MutationCtx,
  { message, project, task, source, modelId: ranId, model: ranLabel, part }: {
    message: Doc<"messages">;
    project: Doc<"projects">;
    task: Doc<"agentTasks"> | null;
    source: Doc<"creditLedger">["source"];
    modelId?: string;
    model?: string;
    part?: "title";
  },
  sent: Totals,
) {
  const modelId = ranId ?? (task ? task.modelId : message.runModel?.modelId);
  const model = ranLabel ?? (task ? task.model : message.runModel?.label ?? "");
  const row = await ctx.db
    .query("creditLedger")
    .withIndex("by_messageId_and_agentTaskId", (q) => q.eq("messageId", message._id).eq("agentTaskId", task?._id))
    .unique();
  if (part === "title" && row?.title) return;
  const title = part === "title" ? sent : row?.title;
  const other = part === "title" ? row : title;
  const totals = other ? sumTotals(sent, other) : sent;
  if (
    row &&
    totals.inputTokens <= row.inputTokens &&
    totals.outputTokens <= row.outputTokens &&
    totals.costUsd <= row.costUsd
  ) {
    return;
  }

  const grown = row
    ? {
        inputTokens: Math.max(row.inputTokens, totals.inputTokens),
        outputTokens: Math.max(row.outputTokens, totals.outputTokens),
        cacheReadTokens: Math.max(row.cacheReadTokens ?? 0, totals.cacheReadTokens ?? 0),
        cacheWriteTokens: Math.max(row.cacheWriteTokens ?? 0, totals.cacheWriteTokens ?? 0),
        ...cachedAtFullPrice(Math.max(row.fullPriceCacheTokens ?? 0, totals.fullPriceCacheTokens ?? 0)),
        costUsd: Math.max(row.costUsd, totals.costUsd),
      }
    : totals;
  const now = Date.now();
  // Incurred cost is independent of charged credits: a courtesy cap must not rebill old usage.
  let added = source === "platform" ? creditsForCost(grown.costUsd) - creditsForCost(row?.costUsd ?? 0) : 0;
  const platformSwarm = message.mode === "swarm" && !message.runModel?.keyId && source === "platform";
  if (platformSwarm) {
    const availability = await readAccountEntitlement(ctx, project.ownerId, now, true);
    if (availability.plan === "free") added = Math.min(added, availability.creditsLeft);
  }
  const credits = (row?.credits ?? 0) + added;
  const fields = { ...grown, ...(title ? { title } : {}), credits, updatedAt: now };
  if (row) {
    await ctx.db.patch("creditLedger", row._id, fields);
  } else {
    await ctx.db.insert("creditLedger", {
      userId: project.ownerId,
      messageId: message._id,
      agentTaskId: task?._id,
      source,
      model,
      ...fields,
    });
  }
  if (added > 0) {
    await chargeAccount(ctx, project.ownerId, added, now);
    // A goal's round is counted as it ends (`endGoalRound`). This came later, e.g. the chat's title.
    const goal = message.goalId && message.status !== "processing" && (await ctx.db.get("chatGoals", message.goalId));
    if (goal) await ctx.db.patch("chatGoals", goal._id, { creditsUsed: goal.creditsUsed + added });
    // The same for a lead's task, which `countLeadCredits` counts as it ends.
    const lead = message.leadId && message.status !== "processing" && (await ctx.db.get("conversations", message.leadId))?.lead;
    if (lead) await ctx.db.patch("conversations", message.leadId!, { lead: { ...lead, creditsUsed: lead.creditsUsed + added } });
  }
  // Promo runs cost us too; the user's own key doesn't. shortcut: the run's
  // total includes its title on the utility model, a small overcount.
  const addedUsd = grown.costUsd - (row?.costUsd ?? 0);
  if (source !== "byok" && addedUsd > 0 && modelId) {
    await addModelSpend(ctx, project.ownerId, modelId, addedUsd, now);
  }
}

/**
 * Right before a run's next model call: whether its reply still runs, and if so
 * `call`, what that call costs if the owner stops it. It replaces the call
 * before it, whose record can have failed: the next totals catch that up.
 */
export const startModelCall = mutation({
  args: {
    internalKey: v.string(),
    messageId: v.id("messages"),
    agentTaskId: v.optional(v.id("agentTasks")),
    /** Left out on the user's own key, and for the title, which is too small to matter. */
    call: v.optional(openModelCallValidator),
    /** The title's call may come after a short reply is done: only a Stop refuses it. */
    part: v.optional(v.literal("title")),
  },
  returns: v.object({ running: v.boolean() }),
  handler: async (ctx, { internalKey, messageId, agentTaskId, call, part }) => {
    validateInternalKey(internalKey);
    const message = await ctx.db.get("messages", messageId);
    if (message?.status !== "processing" && !(part === "title" && message?.status === "completed")) return { running: false };
    // A worker whose task has ended, e.g. one the user stopped, makes no more calls.
    const task = agentTaskId ? await ctx.db.get("agentTasks", agentTaskId) : null;
    if (task?.status === "done" || task?.status === "error") return { running: false };
    if (call) {
      const before = await openCall(ctx, messageId, agentTaskId);
      if (before) await ctx.db.delete("openModelCalls", before._id);
      await ctx.db.insert("openModelCalls", {
        ...call, messageId, projectId: message.projectId, agentTaskId, startedAt: Date.now(),
      });
    }
    return { running: true };
  },
});

const openCallsOf = (ctx: QueryCtx, messageId: Id<"messages">) =>
  ctx.db
    .query("openModelCalls")
    .withIndex("by_messageId_and_agentTaskId", (q) => q.eq("messageId", messageId))
    .take(MAX_SWARM_AGENTS + 1);

/**
 * Charges the calls a Stop lands on: their input, and the reply text written so
 * far. The run never sees their answer, so nobody else can. The estimate goes on
 * top of the run's totals before the call, and the ledger only grows: a call it
 * already holds, or whose usage still arrives, is not charged twice.
 * shortcut: without the relay no text is known, so only the input is charged.
 */
export const chargeStoppedCalls = internalMutation({
  args: { messageId: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    const message = await ctx.db.get("messages", messageId);
    const project = message && (await ctx.db.get("projects", message.projectId));
    if (!message || !project) return null;
    const text = await readLiveText(ctx, messageId);
    for (const { agentTaskId, startedAt, source, modelId, model, before, ...call } of await openCallsOf(ctx, messageId)) {
      const task = agentTaskId ? await ctx.db.get("agentTasks", agentTaskId) : null;
      // A worker that ended by itself has no call running; one the user stopped can still be on its last.
      if (agentTaskId && task?.status !== "running" && !task?.stoppedByUser) continue;
      // Text from before the call belongs to an earlier turn or attempt.
      const written = !agentTaskId && text && text.updatedAt >= startedAt ? text.start + text.text.length : 0;
      const outputTokens = Math.floor(written / CHARS_PER_TOKEN);
      await addRunUsage(ctx, { message, project, task, source, modelId, model }, {
        inputTokens: before.inputTokens + call.inputTokens,
        outputTokens: before.outputTokens + outputTokens,
        cacheReadTokens: before.cacheReadTokens + call.cacheReadTokens,
        cacheWriteTokens: before.cacheWriteTokens,
        costUsd: before.costUsd + call.inputUsd + (outputTokens * call.outputUsdPerMTok) / 1e6,
      });
    }
    return null;
  },
});

/** Settles a reply's open calls as it ends. Only a Stop is charged: a failed or lost call is ours to pay. */
export async function settleOpenCalls(ctx: MutationCtx, messageId: Id<"messages">, stopped: boolean) {
  const calls = await openCallsOf(ctx, messageId);
  if (calls.length === 0) return;
  if (stopped) {
    try {
      // Its own transaction, so a billing error can't keep a run from stopping.
      await ctx.runMutation(internal.credits.chargeStoppedCalls, { messageId });
    } catch (error) {
      console.error("[credits] failed to charge a stopped call", { messageId }, error);
    }
  }
  for (const { _id } of calls) await ctx.db.delete("openModelCalls", _id);
}

/**
 * Charges `userId` for one dictation transcribed on the platform key
 * (`/api/transcribe`). The route calls it once per request, after the provider
 * answered. shortcut: no ledger row, since the ledger is per run, and no
 * `addModelSpend`, so dictation is missing from usage history and from the
 * admin's site spend; add both if dictation spend starts to matter.
 */
export const recordTranscriptionUsage = mutation({
  args: { internalKey: v.string(), userId: v.string(), costUsd: v.number() },
  returns: v.null(),
  handler: async (ctx, { internalKey, userId, costUsd }) => {
    validateInternalKey(internalKey);
    if (!Number.isFinite(costUsd) || costUsd < 0) {
      throw appError("INVALID_ARGUMENT", "Cost must be finite and not negative");
    }
    const credits = creditsForCost(costUsd);
    if (credits > 0) {
      await chargeAccount(ctx, userId, credits, Date.now());
    }
    return null;
  },
});

/** Claims one execution before inference. A cached old budget proves an execution already started. */
const admissionResultValidator = v.object({ allowed: v.boolean(), limit: v.union(v.number(), v.null()), reason: v.optional(v.string()),
  mode: v.optional(v.union(v.literal("plan"), v.literal("swarm"))), runModel: v.optional(runModelValidator) });

export const claimExecution = mutation({
  args: {
    internalKey: v.string(), messageId: v.id("messages"), projectId: v.id("projects"),
    conversationId: v.id("conversations"), runId: v.string(), legacyStarted: v.optional(v.boolean()),
  },
  returns: admissionResultValidator,
  handler: async (ctx, args): Promise<Infer<typeof admissionResultValidator>> => {
    validateInternalKey(args.internalKey);
    const message = await ctx.db.get("messages", args.messageId);
    const project = await ctx.db.get("projects", args.projectId);
    const conversation = await ctx.db.get("conversations", args.conversationId);
    const refused = (reason?: string) => ({ allowed: false, limit: null, reason, mode: undefined, runModel: undefined });
    if (!message || !project || project.deletingAt !== undefined || !conversation ||
      message.projectId !== project._id || message.conversationId !== conversation._id ||
      conversation.projectId !== project._id || message.role !== "assistant" || message.status !== "processing") return refused();
    // A bot's run (ADR 0017) goes by its own row, found through the message, never by what the caller says.
    const botRun = conversation.botId ? await runOfMessage(ctx, message._id) : null;
    if (conversation.botId && (botRun?.status !== "running" || message.mode === "swarm")) {
      return refused("This message doesn't belong to a running bot, so nothing was done.");
    }
    const saved = message.creditAdmission;
    const view = (limit: number | null) => ({ allowed: true, limit, reason: undefined, mode: message.mode, runModel: message.runModel });
    if (saved) return saved.runId === args.runId ? view(saved.limit) : refused();
    const account = await accountFor(ctx, project.ownerId);
    const byok = Boolean(message.runModel?.keyId);
    const swarm = !byok && message.mode === "swarm";
    const availability = byok ? null : await readAccountEntitlement(ctx, project.ownerId, Date.now(), true);
    if (availability && !availability.platformAllowed) return refused(PLATFORM_UNAVAILABLE_MESSAGE);
    const left = availability?.creditsLeft ?? 0;
    const grandfathered = args.legacyStarted === true;
    if (!byok && !grandfathered && left < (swarm ? MIN_SWARM_CREDITS : 1)) {
      return refused(swarm ? SWARM_CREDIT_MESSAGE : (availability && platformCreditRefusal(availability)) ?? undefined);
    }
    let otherLiveSwarm = false;
    if (swarm && account?.activeSwarmMessageId && account.activeSwarmMessageId !== message._id) {
      const active = await ctx.db.get("messages", account.activeSwarmMessageId);
      otherLiveSwarm = active?.status === "processing";
      if (otherLiveSwarm && !grandfathered) return refused("Another swarm is already underway. Let it finish or stop it before starting a new one.");
    }
    // A goal's round gets at most what is left of the goal's own limit.
    const goal = message.goalId ? await ctx.db.get("chatGoals", message.goalId) : null;
    const goalLeft = goal ? Math.max(0, goal.maxCredits - goal.creditsUsed) : left;
    // A run a lead chat started gets at most what is left of that chat's limit, and nothing once the chat is gone.
    const leadLeft = message.leadId ? await leadCreditsLeft(ctx, message.leadId) : left;
    if (message.leadId && !byok && leadLeft < 1) return refused(LEAD_CREDITS_REFUSAL);
    const limit = byok || swarm ? null : Math.min(left, botRun?.reservedCredits ?? left, goalLeft, leadLeft);
    await ctx.db.patch("messages", message._id, { creditAdmission: { runId: args.runId, limit, swarm } });
    if (swarm && !otherLiveSwarm) {
      if (account) await ctx.db.patch("creditAccounts", account._id, { activeSwarmMessageId: message._id });
      else await ctx.db.insert("creditAccounts", { userId: project.ownerId, plan: "free", ...currentUsage(null, Date.now()), activeSwarmMessageId: message._id });
    }
    return view(limit);
  },
});

/** Read live on every worker replay: a cached start step cannot resurrect a cancelled parent. */
const workerAdmissionResultValidator = v.object({
  allowed: v.boolean(), continuation: v.boolean(), runModel: v.optional(runModelValidator),
  legacyResult: v.optional(v.object({ summary: v.string(), steps: v.array(messageStepValidator), selfCheck: v.optional(v.string()) })),
});

export const workerAdmission = mutation({
  args: { internalKey: v.string(), messageId: v.id("messages"), projectId: v.id("projects"), agentTaskId: v.id("agentTasks"), runId: v.string(), legacyStarted: v.optional(v.boolean()) },
  returns: workerAdmissionResultValidator,
  handler: async (ctx, args): Promise<Infer<typeof workerAdmissionResultValidator>> => {
    validateInternalKey(args.internalKey);
    const message = await ctx.db.get("messages", args.messageId);
    const task = await ctx.db.get("agentTasks", args.agentTaskId);
    const project = await ctx.db.get("projects", args.projectId);
    // Only the old execution's cached start can request this; the worker also requires its cached finish.
    if (args.legacyStarted && task?.workerRunId === undefined && task?.status === "done" && task.summary !== undefined &&
      project && project.deletingAt === undefined && message?.projectId === args.projectId && message.role === "assistant" &&
      message.mode === "swarm" && task.messageId === message._id && task.projectId === args.projectId) {
      const children = task.role === "sub-orchestrator" ? await ctx.db.query("agentTasks")
        .withIndex("by_message", q => q.eq("messageId", args.messageId)).take(MAX_SWARM_AGENTS) : [];
      return { allowed: false, continuation: false, runModel: undefined, legacyResult: { summary: task.summary, selfCheck: task.selfCheck,
        steps: [...task.steps, ...children.filter(child => child.parentTaskId === task.taskId).flatMap(child => child.steps)] } };
    }
    const allowed = Boolean(project && project.deletingAt === undefined && message?.projectId === args.projectId &&
      message.role === "assistant" && message.status === "processing" && message.mode === "swarm" &&
      task?.messageId === args.messageId && task.projectId === args.projectId && (task.workerRunId === undefined || task.workerRunId === args.runId) &&
      (task.status === "queued" || task.status === "running" || ((task.status === "done" || task.stoppedByUser) && task.workerRunId === args.runId)));
    if (allowed && task && !task.workerRunId) await ctx.db.patch("agentTasks", task._id, { workerRunId: args.runId });
    return { allowed, continuation: allowed && (message?.creditAdmission?.swarm === true || !message?.creditAdmission), runModel: allowed ? message?.runModel : undefined, legacyResult: undefined };
  },
});
