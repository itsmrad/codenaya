import { v } from "convex/values";

import { turnHeartbeat } from "../src/features/conversations/agent-steps";
import {
  ENV_VAR_SAVED,
  MAX_ANSWER_LENGTH,
  MAX_OPTION_LENGTH,
  MAX_QUESTION_DETAIL_LENGTH,
  MAX_QUESTION_LENGTH,
  MAX_QUESTION_OPTIONS,
} from "../src/features/conversations/run-questions";
import { detectCredential } from "../src/features/integrations/credential-guard";
import { isValidEnvKey } from "../src/features/integrations/env-keys";
import type { Doc, Id } from "./_generated/dataModel";
import { type MutationCtx, type QueryCtx, mutation, query } from "./_generated/server";
import { verifyAuth } from "./auth";
import { appError } from "./errors";
import { validateInternalKey } from "./internalKey";
import { recordProgress } from "./messageSteps";
import { getOwnedProject } from "./projects";
import { scheduleAlert } from "./pushSubscriptions";
import schema from "./schema";

/**
 * Questions a run asks its owner and waits for. A run asks through
 * `src/features/conversations/server/wait-for-answer.ts`, which also keeps the
 * answer: `endRun` deletes these rows.
 */

/** Most waiting questions listed. A run waits for one at a time, and each of its helpers for one. */
const MAX_LISTED = 50;

const rowValidator = schema.tables.runQuestions.validator;
const ref = { messageId: v.id("messages"), invocationId: v.string() };
type Ref = { messageId: Id<"messages">; invocationId: string };

const findQuestion = (ctx: QueryCtx, { messageId, invocationId }: Ref) =>
  ctx.db
    .query("runQuestions")
    .withIndex("by_messageId_and_invocationId", (q) => q.eq("messageId", messageId).eq("invocationId", invocationId))
    .unique();

/** Whether the helper that asked is done, failed or was stopped, so nobody waits for the answer. */
const askerEnded = async (ctx: QueryCtx, { agentTaskId }: Doc<"runQuestions">) => {
  if (!agentTaskId) return false;
  const task = await ctx.db.get("agentTasks", agentTaskId);
  return !task || task.status === "done" || task.status === "error";
};

/** Asking and answering show that the run is alive: it writes nothing while it waits, and two waits outlast the lost-run limit. */
const recordAlive = (ctx: MutationCtx, message: Doc<"messages">) =>
  recordProgress(ctx, message, [turnHeartbeat(Date.now())]);

/** Asks the owner of the run's project. Only during the run, and once per `invocationId`: a repeated step finds its own question. */
export const create = mutation({
  args: {
    internalKey: v.string(),
    ...ref,
    ...rowValidator.pick("agentTaskId", "question", "detail", "options", "allowText", "envVarName", "expiresAt").fields,
  },
  returns: v.null(),
  handler: async (ctx, { internalKey, ...asked }) => {
    validateInternalKey(internalKey);
    if (await findQuestion(ctx, asked)) return null;

    const message = await ctx.db.get("messages", asked.messageId);
    if (!message || message.status !== "processing") throw appError("CONFLICT", "This run has ended");
    const project = await ctx.db.get("projects", message.projectId);
    if (!project || project.deletingAt !== undefined) throw appError("NOT_FOUND", "Project not found");
    assertQuestion(asked);

    await ctx.db.insert("runQuestions", {
      ...asked,
      projectId: message.projectId,
      conversationId: message.conversationId,
      ownerId: project.ownerId,
      status: "pending",
    });
    // A goal's next round is a new run, and this row is gone by then.
    const goal = asked.envVarName && message.goalId ? await ctx.db.get("chatGoals", message.goalId) : null;
    if (goal && asked.envVarName) {
      const askedEnvVars = [...new Set([...(goal.askedEnvVars ?? []), asked.envVarName])];
      await ctx.db.patch("chatGoals", goal._id, { askedEnvVars });
    }
    await recordAlive(ctx, message);
    await scheduleAlert(ctx, message.projectId, "needsYou", asked.expiresAt);
    return null;
  },
});

const assertQuestion = ({ question, detail = "", options, allowText, envVarName }: Pick<
  Doc<"runQuestions">,
  "question" | "detail" | "options" | "allowText" | "envVarName"
>) => {
  if (
    !question.trim() ||
    question.length > MAX_QUESTION_LENGTH ||
    detail.length > MAX_QUESTION_DETAIL_LENGTH ||
    options.length > MAX_QUESTION_OPTIONS ||
    (options.length === 0 && !allowText) ||
    // Words are kept and reach the model, so a card that asks for a value takes none.
    (envVarName !== undefined && (allowText || !isValidEnvKey(envVarName))) ||
    options.some(({ label }) => !label.trim() || label.length > MAX_OPTION_LENGTH) ||
    new Set(options.map(({ id }) => id)).size !== options.length
  ) {
    throw appError("INVALID_ARGUMENT", "This question can't be asked as it is");
  }
};

/** Polled by the waiting run. Null when the question is gone, which means that the run ended. */
export const get = query({
  args: { internalKey: v.string(), ...ref },
  returns: v.union(v.null(), rowValidator.pick("status", "expiresAt")),
  handler: async (ctx, { internalKey, ...asked }) => {
    validateInternalKey(internalKey);
    const row = await findQuestion(ctx, asked);
    if (!row) return null;
    const ended = row.status === "pending" && (await askerEnded(ctx, row));
    return { status: ended ? "expired" as const : row.status, expiresAt: row.expiresAt };
  },
});

/**
 * Ends the wait and returns how it ended, in one transaction: an answer lands
 * either before it and counts, or after it and is told that it is late.
 */
export const expire = mutation({
  args: { internalKey: v.string(), ...ref },
  returns: v.union(v.null(), rowValidator.pick("answer")),
  handler: async (ctx, { internalKey, ...asked }) => {
    validateInternalKey(internalKey);
    const row = await findQuestion(ctx, asked);
    if (!row) return null;
    if (row.status === "pending") await ctx.db.patch("runQuestions", row._id, { status: "expired" });
    return row.answer ? { answer: row.answer } : {};
  },
});

/**
 * The questions waiting for the caller, in the order they lapse. No wall clock,
 * because a query isn't rerun as time passes: the client withdraws a lapsed one.
 */
export const listOwnPending = query({
  args: {},
  returns: v.array(
    rowValidator
      .pick("projectId", "conversationId", "messageId", "agentTaskId", "question", "detail", "options", "allowText", "envVarName", "expiresAt")
      .extend({ _id: v.id("runQuestions"), projectName: v.string() }),
  ),
  handler: async (ctx) => {
    const { subject } = await verifyAuth(ctx);
    const pending = await ctx.db
      .query("runQuestions")
      .withIndex("by_ownerId_and_status", (q) => q.eq("ownerId", subject).eq("status", "pending"))
      .take(MAX_LISTED);

    const listed = await Promise.all(
      pending.map(async (row) => {
        const { _id, projectId, conversationId, messageId, agentTaskId, question, detail, options, allowText, envVarName, expiresAt } = row;
        const project = await ctx.db.get("projects", projectId);
        if (!project || project.deletingAt !== undefined || project.ownerId !== subject) return null;
        if (await askerEnded(ctx, row)) return null;
        return {
          _id, projectId, projectName: project.name, conversationId, messageId,
          question, detail, options, allowText, expiresAt,
          ...(agentTaskId === undefined ? {} : { agentTaskId }),
          ...(envVarName === undefined ? {} : { envVarName }),
        };
      }),
    );
    return listed.filter((row) => row !== null).sort((a, b) => a.expiresAt - b.expiresAt);
  },
});

/**
 * The owner's answer: one of the options, or their own words where the question
 * allows them. One that comes too late returns why instead of throwing, because
 * a throw would roll back the expiry: "expired" when the agent stopped waiting
 * or its run or task ended, "answered" when an earlier answer stands.
 */
export const answer = mutation({
  args: { id: v.id("runQuestions"), optionId: v.optional(v.string()), text: v.optional(v.string()) },
  returns: v.union(v.literal("recorded"), v.literal("answered"), v.literal("expired")),
  handler: async (ctx, { id, optionId, text }) => {
    const { subject } = await verifyAuth(ctx);
    const row = await ctx.db.get("runQuestions", id);
    if (!row) return "expired";
    if (row.ownerId !== subject) throw appError("FORBIDDEN", "Unauthorized to answer this question");
    await getOwnedProject(ctx, row.projectId, subject);
    if (row.status !== "pending") return row.status;

    const message = await ctx.db.get("messages", row.messageId);
    if (message?.status !== "processing" || row.expiresAt <= Date.now() || (await askerEnded(ctx, row))) {
      await ctx.db.patch("runQuestions", id, { status: "expired" });
      return "expired";
    }

    const { envVarName } = row;
    if (envVarName !== undefined && optionId === ENV_VAR_SAVED) {
      const saved = await ctx.db
        .query("projectEnvVars")
        .withIndex("by_project_and_key", (q) => q.eq("projectId", row.projectId).eq("key", envVarName))
        .first();
      if (!saved) throw appError("INVALID_ARGUMENT", `${envVarName} is not saved in this project yet.`);
    }

    await ctx.db.patch("runQuestions", id, { status: "answered", answer: checkedAnswer(row, optionId, text) });
    await recordAlive(ctx, message);
    return "recorded";
  },
});

const checkedAnswer = (
  { options, allowText }: Doc<"runQuestions">,
  optionId: string | undefined,
  text: string | undefined,
): NonNullable<Doc<"runQuestions">["answer"]> => {
  if (optionId !== undefined && text === undefined) {
    if (options.some((option) => option.id === optionId)) return { optionId };
    throw appError("INVALID_ARGUMENT", "That is not one of the answers.");
  }
  const words = text?.trim();
  if (!words || optionId !== undefined || !allowText) throw appError("INVALID_ARGUMENT", "Choose one of the answers.");
  if (words.length > MAX_ANSWER_LENGTH) {
    throw appError("INVALID_ARGUMENT", `Keep an answer under ${MAX_ANSWER_LENGTH.toLocaleString("en-US")} characters.`);
  }
  if (detectCredential(words).detected) {
    throw appError("INVALID_ARGUMENT", "Credentials cannot be sent in chat. Use the secure Integrations flow.");
  }
  return { text: words };
};
