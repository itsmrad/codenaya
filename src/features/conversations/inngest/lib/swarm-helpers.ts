import type { AgentResult } from "@inngest/agent-kit";
import type { GetStepTools } from "inngest";

import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { turnHeartbeat } from "../../agent-steps";
import { SWARM_NEWS_EVENT, wakeSwarm } from "../../server/swarm-news";
import { SUBORCH_TIMEOUT_MS, WORKER_TIMEOUT_MS } from "../../swarm";
import { cleanupSwarmSandboxes } from "../../swarm-sandbox";
import { ANSWER_NOTE, HELPERS_AT_WORK_NOTE, HELPER_NEWS_NOTE, INTEGRATE_NOTE, MAX_SWARM_TALK_TURNS } from "../constants";
import type { RunCap } from "./run-cap";
import { taskReport } from "./task-report";

/** What a swarm run knows of its helpers. Rebuilt on every replay from the steps that changed it, in their order. */
export interface SwarmState {
  delegated: boolean;
  /** Lowers the run's step limit: helpers did most of the work. */
  workersWrote?: boolean;
  /** The helpers this run started and has read no report of; undefined in a run that awaits its workers. */
  atWork?: { taskId: string; title: string; ownedPaths: string[] }[];
}

/**
 * How long one wait lasts without news, so the longest that news waits whose
 * event was lost. Each wait also beats the run's heartbeat and ends helpers
 * that ran out of time.
 */
export const SWARM_WAIT_MS = 60_000;

const TIMED_OUT = "The worker failed or timed out.";
const NOTHING_WRITTEN = "Error: No worker wrote any files; build these tasks yourself, except what the user stopped.";

/** Which news ends a wait: any, or only that no helper is at work any more. */
interface Rest {
  untilAllReported: boolean;
  /** As in `messageQueue.readSteers`. */
  after?: number;
  images: boolean;
}

/** The main agent's side of its helpers (ADR 0027): it waits for them without a model call, and reads what they report. */
export const createSwarmHelpers = ({ internalKey, messageId, state, runCap, step }: {
  internalKey: string;
  messageId: Id<"messages">;
  state: SwarmState;
  runCap?: RunCap;
  step: GetStepTools<typeof inngest>;
}) => {
  const running = () => Boolean(state.atWork?.length);
  let talkTurns = 0;

  /** Ends the helpers that are past their time. A cancelled worker reports nothing, so its row is closed here. */
  const endLate = async (open: { agentTaskId: Id<"agentTasks">; role: "worker" | "sub-orchestrator"; createdAt: number }[], now: number) => {
    const late = open.filter(({ role, createdAt }) => createdAt + (role === "sub-orchestrator" ? SUBORCH_TIMEOUT_MS : WORKER_TIMEOUT_MS) <= now);
    if (!late.length) return 0;
    await inngest.send(late.map(({ agentTaskId }) => ({ name: "agent-task/cancel", data: { agentTaskId } })));
    for (const { agentTaskId } of late) {
      await convex.mutation(api.agentTasks.finishTask, { internalKey, agentTaskId, status: "error", error: TIMED_OUT });
    }
    return late.length;
  };

  /** Inside a step. News that came before the wait began has no event left to end it, so this sends one. */
  const look = async ({ untilAllReported, after, images }: Rest) => {
    const now = Date.now();
    const { ended, unread, open } = await convex.query(api.helperReports.look, {
      internalKey, messageId, images, ...(after === undefined ? {} : { after }),
    });
    let news = ended;
    if (!ended) {
      await convex.mutation(api.system.upsertMessageSteps, { internalKey, messageId, steps: [turnHeartbeat(now)] })
        .catch((error) => console.error("[swarm] failed to record the heartbeat", error));
      const late = await endLate(open, now);
      news = open.length === late || (!untilAllReported && (unread || late > 0));
    }
    if (news) await wakeSwarm(messageId);
    return { news, credits: await runCap?.read() };
  };

  return {
    /** Whether a helper has not reported yet. */
    running,
    /** Turns that began while helpers were at work. */
    talkTurns: () => talkTurns,
    /**
     * Until there is news, without a model call. The wait and the look start together: news from
     * before is found by the look, news from after ends the wait.
     */
    rest: async (options: Rest) => {
      const rest = { ...options, untilAllReported: options.untilAllReported || talkTurns >= MAX_SWARM_TALK_TURNS };
      for (;;) {
        const [{ news, credits }] = await Promise.all([
          step.run("swarm-look", () => look(rest)),
          step.waitForEvent("swarm-wait", {
            event: SWARM_NEWS_EVENT, if: "event.data.messageId == async.data.messageId", timeout: SWARM_WAIT_MS,
          }),
        ]);
        runCap?.note(credits);
        // The reply ended without this run: the next model call is refused, as anywhere else.
        if (news) return;
      }
    },
    /** What `turn` has to know of the helpers, or null when nothing is new. `results` are the run's turns so far. */
    readNews: async (turn: number, results: AgentResult[]) => {
      if (!running()) return null;
      // Undefined in a turn that was read before helpers could write.
      const { reports, messages = [], open, credits } = await step.run("read-helper-reports", async () => {
        const read = await convex.mutation(api.helperReports.read, { internalKey, messageId, turn });
        if (!read.open.length) {
          const snapshotId = await convex.query(api.agentTasks.getSeedSnapshot, { internalKey, messageId });
          if (snapshotId) await cleanupSwarmSandboxes({ messageId, snapshotId });
        }
        return { ...read, credits: await runCap?.read() };
      });
      // What they used counts before this run's next model call.
      runCap?.note(credits);
      state.atWork = open;
      if (open.length) talkTurns += 1;
      state.workersWrote ||= reports.some(({ writtenPaths }) => writtenPaths.length > 0);
      if (!open.length && !state.workersWrote) {
        // Nothing was written, so the call that started them was no write either: it can't complete a first build (#338).
        const started = results.flatMap(({ toolCalls }) => toolCalls).findLast(({ tool }) => tool.name === "delegateTasks");
        if (started) started.content = { data: NOTHING_WRITTEN };
      }
      if (!reports.length && !messages.length && open.length) return null;
      return [
        HELPER_NEWS_NOTE,
        ...messages.map(({ taskId, title, text, asks }) => `## ${taskId}: ${title} ${asks ? "asks" : "says"}\n${text}`),
        ...(messages.some(({ asks }) => asks) ? [ANSWER_NOTE] : []),
        ...reports.map(taskReport),
        open.length ? `${HELPERS_AT_WORK_NOTE}\n${open.map(({ taskId, title, ownedPaths }) => `- ${taskId}: ${title}: ${ownedPaths.join(", ")}`).join("\n")}`
          : state.workersWrote ? INTEGRATE_NOTE : NOTHING_WRITTEN,
      ].join("\n\n");
    },
  };
};

export type SwarmHelpers = ReturnType<typeof createSwarmHelpers>;
