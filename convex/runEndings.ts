import type { GoalRound } from "../src/features/conversations/goal";
import { saysNothingToReport } from "../src/features/bots/limits";
import { type AgentStep, PARTIAL_STEP, closeOpenSteps, runWrittenPaths, sanitizeAgentText } from "../src/features/conversations/agent-steps";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { recordRunFinished } from "./activationEvents";
import { closeOpenTasks } from "./agentTasks";
import { endBotRun, runOfMessage } from "./botRunEnd";
import { answerChatApp } from "./chatApps";
import { endGoalRound } from "./chatGoals";
import { countLeadCredits, settleOpenCalls } from "./credits";
import { QUEUE_PAUSES, pauseQueue, releaseSteers } from "./messageQueue";
import { mergeMessageSteps, readLiveText, readRun } from "./messageSteps";
import { scheduleAlert } from "./pushSubscriptions";

/**
 * Longest reply `partialTextStep` cleans. Unclosed markup repeated by a looping
 * model takes the cleaner quadratic time: 0.1 s at this length, 0.4 s at twice
 * it, and a mutation may use 1 s.
 */
const MAX_CLEANED = 32_000;

/**
 * Newest approvals `endRun` looks through. A run waits on one at a time, so the
 * open one is the newest; one missed here still can't be approved or claimed.
 */
const MAX_APPROVALS_CLOSED = 20;

/** Most replies still being written that a deletion stops; one run at a time is normal. */
const MAX_STOPPED_REPLIES = 20;

/** Most questions `endRun` deletes: a run has 750 steps (`MAX_RUN_INNGEST_STEPS`) and each question takes at least three. */
const MAX_QUESTIONS_DELETED = 250;

/**
 * The step that keeps the text a run left unfinished, or none when the ended
 * reply already shows it. A run that answered can still end as an error
 * (stuck, build not verified): then the text is its content. A turn recorded
 * with its tool calls left no text here (`endLiveTurn`).
 */
function partialTextStep(text: Doc<"runText">, content: string): AgentStep[] {
  const shown = text.text.trim();
  if (content.includes(shown)) return [];
  // shortcut: a longer reply that holds markup shows this text twice, clean only the part around it if that is ever seen.
  if (content.length <= MAX_CLEANED && sanitizeAgentText(content).includes(shown)) return [];
  return [{
    id: `${PARTIAL_STEP}${text.turn}`,
    kind: "thinking",
    words: true,
    // Whole, as it was on screen: one step a run, and at most `MAX_LIVE_TEXT`
    // characters, 96 KB of a document's 1 MB. Of a longer text only the end is stored, and it says so.
    text: text.start > 0 ? `…${shown}` : shown,
    status: "done",
    startedAt: text._creationTime,
  }];
}

/**
 * The one place a reply ends: completed, failed, stopped or lost. In the
 * caller's transaction it records the run's outcome, moves the live steps to
 * the message with those still open closed, and stores the final status with
 * whatever `fields` the ending writes. Text a stopped or failed run left
 * unfinished becomes a step, never content, so it stays out of the next prompt.
 * A bot's run ends with its reply (ADR 0017), and a stopped model call is charged (ADR 0011).
 * After a person's run that did not succeed, the messages waiting for it wait for the person (ADR 0020).
 * An answer beside a run ends alone: it is no run of the project, and nothing waits for it (ADR 0024).
 * A goal's round decides here whether another follows (`endGoalRound`).
 * An approval it still waited for expires, so nobody is asked about a run that is over. Its questions go,
 * because the run keeps the answers itself (`wait-for-answer.ts`).
 * The first ending stands: callers skip a reply that is no longer processing.
 */
export async function endRun(
  ctx: MutationCtx,
  message: Doc<"messages">,
  outcome: "ok" | "error" | "cancelled",
  fields: Partial<Pick<Doc<"messages">, "content" | "stuck" | "suggestions" | "firstBuild" | "completedAt" | "ending">> = {},
  { buildUnchecked = false, stoppedByLimit = false, goalRound }: {
    /** This "error" is only a build nobody could check, so what waits still starts. */
    buildUnchecked?: boolean;
    /** Out of credits. The caller paused what waits. */
    stoppedByLimit?: boolean;
    /** What a goal's round did. Without it the goal stops. */
    goalRound?: GoalRound;
  } = {},
) {
  const completedAt = fields.completedAt ?? Date.now();
  const botRun = await runOfMessage(ctx, message._id);
  // Before the patch: it only counts a reply that is still processing.
  const quiet = botRun !== null && outcome === "ok" && saysNothingToReport(fields.content ?? "")
    // Its word alone would hide a change it made.
    && runWrittenPaths((await readRun(ctx, message)).steps ?? []).length === 0;
  if (!message.aside) await recordRunFinished(ctx, message, outcome, { byBot: botRun !== null, quiet });
  if (quiet) await ctx.db.patch("botRuns", botRun._id, { nothingToReport: true });
  // Before the pause, so they wait for the person like the rest.
  await releaseSteers(ctx, message);
  if (botRun) await endBotRun(ctx, botRun, outcome);
  // Before the live text goes: it says how much a stopped call had written.
  await settleOpenCalls(ctx, message._id, outcome === "cancelled");
  await countLeadCredits(ctx, message);
  // After the charge, which counts toward the goal's limit. A goal that goes on fixes its own build, so nothing waits for the person.
  const goalGoesOn = await endGoalRound(ctx, message, {
    outcome, stuck: Boolean(fields.stuck), stoppedByLimit, runLimit: fields.ending === "run_limit", round: goalRound,
  });
  if (!botRun && !message.aside && outcome !== "ok" && !buildUnchecked && !goalGoesOn) {
    await pauseQueue(ctx, message.projectId, QUEUE_PAUSES[outcome]);
  }
  const { live, steps } = await readRun(ctx, message);
  const text = await readLiveText(ctx, message._id);
  const partial = text && outcome !== "ok" ? partialTextStep(text, fields.content ?? "") : [];
  await ctx.db.patch("messages", message._id, {
    ...fields,
    status: outcome === "cancelled" ? "cancelled" : "completed",
    completedAt,
    ...(steps || partial.length
      ? { steps: closeOpenSteps(mergeMessageSteps(steps ?? [], partial), outcome === "error", completedAt) }
      : {}),
  });
  if (live) await ctx.db.delete("runLive", live._id);
  if (text) await ctx.db.delete("runText", text._id);
  const approvals = await ctx.db
    .query("mcpApprovals")
    .withIndex("by_message", (q) => q.eq("messageId", message._id))
    .order("desc")
    .take(MAX_APPROVALS_CLOSED);
  for (const approval of approvals) {
    if (approval.status !== "pending") continue;
    await ctx.db.patch("mcpApprovals", approval._id, { status: "expired", resolvedAt: Date.now() });
  }
  const questions = await ctx.db
    .query("runQuestions")
    .withIndex("by_messageId_and_invocationId", (q) => q.eq("messageId", message._id))
    .take(MAX_QUESTIONS_DELETED);
  for (const question of questions) await ctx.db.delete("runQuestions", question._id);
  // A cancelled run's open rows stay as they are: the board shows them Cancelled, not Error.
  if (outcome !== "cancelled") await closeOpenTasks(ctx, message._id);
  // The run the command started is still going beside this answer.
  if (!message.aside) await answerChatApp(ctx, message, outcome);
  // Not for a cancelled run, whose owner knows it ended, a bot's run that found nothing unless a pipeline waits
  // for its owner, an answer while the run goes on, or a goal's round that another follows.
  if (outcome !== "cancelled" && (!quiet || botRun?.pipelineRunId) && !message.aside && !goalGoesOn) {
    await scheduleAlert(ctx, message.projectId, outcome === "ok" || buildUnchecked ? "finished" : "failed");
  }
}

/** For a project being deleted. As a Stop does, so the model call under way is charged before its rows go. */
export async function stopProjectReplies(ctx: MutationCtx, projectId: Id<"projects">) {
  const running = await ctx.db
    .query("messages")
    .withIndex("by_project_status", (q) => q.eq("projectId", projectId).eq("status", "processing"))
    .take(MAX_STOPPED_REPLIES);
  for (const message of running) await endRun(ctx, message, "cancelled");
}
