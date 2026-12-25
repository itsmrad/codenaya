import { getConvexSize, v } from "convex/values";

import { FILE_WRITE_TOOLS, runWrittenPaths, type AgentStep } from "../src/features/conversations/agent-steps";
import type { Doc, Id } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { verifyAuth } from "./auth";
import { filePathOf } from "./files";
import { readRun } from "./messageSteps";
import { getOwnedProject } from "./projects";

/** Replies carry their steps, so the read is bounded by size as well as by count: far below a transaction's 16 MiB. */
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_MESSAGES = 1000;
/** A run's clock and the database's are not the same one. */
const SLACK_MS = 5000;
const MAX_TEXT = 140;

const messageLinkValidator = v.object({
  messageId: v.id("messages"),
  conversationId: v.id("conversations"),
  text: v.string(),
  /** False for a message a later request took the place of: the chat no longer shows it. */
  shown: v.boolean(),
});

interface Budget {
  bytes: number;
  messages: number;
}
const isSpent = ({ bytes, messages }: Budget) => bytes > MAX_BYTES || messages > MAX_MESSAGES;

/** The project's replies, newest first, until the budget is spent. */
async function* newestReplies(ctx: QueryCtx, projectId: Id<"projects">, budget: Budget, before = Infinity) {
  const streams = (["processing", "completed", "cancelled"] as const).map((status) =>
    ctx.db
      .query("messages")
      .withIndex("by_project_status", (q) => q.eq("projectId", projectId).eq("status", status).lte("_creationTime", before))
      .order("desc")
      [Symbol.asyncIterator](),
  );
  const next = async (stream: (typeof streams)[number]) => {
    const { value, done } = await stream.next();
    if (done) return null;
    budget.bytes += getConvexSize(value);
    budget.messages += 1;
    return value as Doc<"messages">;
  };
  const heads = await Promise.all(streams.map(next));
  while (!isSpent(budget)) {
    const at = heads.reduce((best, head, i) => (head && head._creationTime > (heads[best]?._creationTime ?? -1) ? i : best), 0);
    const message = heads[at];
    if (!message) return;
    // An answer beside the run only reads (ADR 0024).
    if (message.role === "assistant" && !message.aside) yield message;
    heads[at] = await next(streams[at]);
  }
}

const timeOf = (step: AgentStep) => step.endedAt ?? step.startedAt;

/** A reply's finished steps that may have written files, its swarm workers' too, latest first. */
const writeSteps = async (ctx: QueryCtx, message: Doc<"messages">, budget: Budget) => {
  const steps = [...((message.status === "processing" ? (await readRun(ctx, message)).steps : message.steps) ?? [])];
  if (steps.some(({ tool }) => tool === "delegateTasks")) {
    for await (const task of ctx.db.query("agentTasks").withIndex("by_message", (q) => q.eq("messageId", message._id))) {
      steps.push(...task.steps);
      budget.bytes += getConvexSize(task);
      if (isSpent(budget)) break;
    }
  }
  return steps
    .filter(({ tool = "", status }) => status === "done" && (FILE_WRITE_TOOLS.has(tool) || tool === "scaffoldViteApp"))
    // Steps of one turn end at the same moment, and the last of them is the later one.
    .reverse()
    .sort((a, b) => timeOf(b) - timeOf(a));
};

/** The path before a rename, when `path` is where the rename put the file or a folder above it. */
const pathBefore = (step: AgentStep, path: string) => {
  const [from, to] = runWrittenPaths([step]);
  return to && (path === to || path.startsWith(`${to}/`)) ? from + path.slice(to.length) : undefined;
};

/** The user's message a reply answers, or the reply when there is none, as in a bot's chat. */
const linkTo = async (ctx: QueryCtx, reply: Doc<"messages">) => {
  const before = await ctx.db
    .query("messages")
    .withIndex("by_conversation", (q) => q.eq("conversationId", reply.conversationId).lte("_creationTime", reply._creationTime))
    .order("desc")
    .take(4);
  const message = before.find(({ role, aside }) => role === "user" && !aside) ?? reply;
  const text = message.content.replace(/\s+/g, " ").trim();
  return {
    messageId: message._id,
    conversationId: message.conversationId,
    text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT).replace(/[\ud800-\udbff]$/, "")}…` : text,
    shown: message.replacedAt === undefined,
  };
};

/**
 * Which message created a file and which one changed it last, from the steps
 * the runs recorded (#353). Null for a file that is gone. Steps name paths, so
 * the file is followed back through the agent's renames; a row keeps its
 * creation time through any rename, so its age alone finds the run that made it.
 */
export const ofFile = query({
  args: { fileId: v.id("files") },
  returns: v.union(
    v.object({
      created: v.union(messageLinkValidator, v.null()),
      lastChanged: v.union(messageLinkValidator, v.null()),
      /** Changed later than any message known: by hand, a restore, a pull, or a rename the steps don't show. */
      changedSince: v.boolean(),
      /** False when the text was last saved before edits had a time, so an edit by hand can't be told. */
      editsKnown: v.boolean(),
      /** False when older replies were left unread. */
      complete: v.boolean(),
    }),
    v.null(),
  ),
  handler: async (ctx, { fileId }) => {
    const identity = await verifyAuth(ctx);
    const file = await ctx.db.get("files", fileId);
    if (!file) return null;
    await getOwnedProject(ctx, file.projectId, identity.subject);
    if (file.type !== "file") return null;
    const content = await ctx.db.query("fileContents").withIndex("by_file", (q) => q.eq("fileId", fileId)).unique();
    const bornAt = file._creationTime;
    const budget: Budget = { bytes: 0, messages: 0 };

    let created: Doc<"messages"> | null = null;
    let looked = 0;
    for await (const reply of newestReplies(ctx, file.projectId, budget, bornAt + SLACK_MS)) {
      const steps = await writeSteps(ctx, reply, budget);
      if (steps.some((step) => step.startedAt - SLACK_MS <= bornAt && bornAt <= timeOf(step) + SLACK_MS)) created = reply;
      // Runs of a project come one after the other, so the file's own is among the nearest.
      if (created || ++looked === 3) break;
    }

    let path = await filePathOf(ctx, file);
    let changed: Doc<"messages"> | null = null;
    let renamed: Doc<"messages"> | null = null;
    let knownAt = bornAt;
    let complete = false;
    walk: for await (const reply of newestReplies(ctx, file.projectId, budget)) {
      for (const step of await writeSteps(ctx, reply, budget)) {
        // Before this row there was another file, or none, at the path.
        if (timeOf(step) + SLACK_MS < bornAt) {
          complete = true;
          break walk;
        }
        const before = step.tool === "renameFile" ? pathBefore(step, path) : undefined;
        if (before) {
          path = before;
          renamed ??= reply;
        } else if (step.tool === "renameFile" || step.tool === "deleteFiles" || !step.targets?.includes(path) || step.error?.includes(path)) {
          continue;
        } else {
          changed = reply;
        }
        knownAt = Math.max(knownAt, timeOf(step));
        if (changed) {
          complete = true;
          break walk;
        }
      }
    }
    if (!isSpent(budget)) complete = true;
    const last = changed ?? renamed;
    return {
      created: created && (await linkTo(ctx, created)),
      lastChanged: last && (await linkTo(ctx, last)),
      changedSince: Math.max(file.updatedAt, content?.updatedAt ?? 0) > knownAt + SLACK_MS,
      editsKnown: !content || content.updatedAt !== undefined,
      complete,
    };
  },
});
