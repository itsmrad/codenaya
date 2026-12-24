import { NonRetriableError } from "inngest";
import { Octokit } from "octokit";

import { runVerdict } from "@/features/conversations/run-verdict";
import { sendMessage } from "@/features/conversations/server/send-message";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { AGENT_MESSAGE_RATE_LIMIT, checkRateLimit } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { failedChecksPrompt, readCommitChecks } from "../server/github-checks";
import { requireJobGithubToken } from "../server/github-token";
import { commitChecksUrl, summarizeChecks } from "../utils/github-checks";
import { WATCH_CHECKS_EVENT, currentFiles } from "./push-to-github";
import { differsFromCommit } from "./pull-from-github";

interface WatchChecksEvent {
  projectId: Id<"projects">;
  userId: string;
  /** The project's pull request and the commit just sent to it. */
  number: number;
  headSha: string;
  /** Fixes already sent since the user's own push. */
  tries: number;
}

const CHECKS_POLL = "2m";
/** An hour and a half. */
const MAX_CHECK_POLLS = 45;
/** No checks after ten minutes: this repository has none. */
const MAX_EMPTY_POLLS = 5;
const RUN_POLL = "2m";
/** Three hours. */
const MAX_RUN_POLLS = 90;

const requireInternalKey = () => {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
  return internalKey;
};

/**
 * "Fix failed checks by itself", off unless the owner turned it on: waits for
 * the checks of a commit sent to the project's own pull request, asks the agent
 * for a fix when they failed, and sends that fix to the same pull request.
 *
 * Waiting reads GitHub and nothing else, so it costs no credits. The fix is a
 * normal chat message, with its credit check, limits and price. The owner's
 * next push or pull ends the wait.
 */
export const fixFailedChecks = inngest.createFunction(
  {
    id: "fix-failed-checks",
    cancelOn: ["github/sync.push", "github/sync.pull"].map((event) => ({
      event,
      if: "event.data.projectId == async.data.projectId",
    })),
    triggers: [{ event: WATCH_CHECKS_EVENT }],
    onFailure: async ({ event, step }) => {
      const { projectId } = event.data.event.data as WatchChecksEvent;
      await step.run("note-failure", () => note(projectId, "GitHub couldn't be reached, so the checks were not followed."));
    },
  },
  async ({ event, step }) => {
    const watch = event.data as WatchChecksEvent;
    const { projectId, tries } = watch;

    let last: { state: string; total: number } | null = null;
    let failed = false;
    for (let poll = 1; poll <= MAX_CHECK_POLLS && !failed; poll++) {
      await step.sleep(`wait-for-checks-${poll}`, CHECKS_POLL);
      const now = await step.run(`read-checks-${poll}`, () => readChecks(watch));
      if (!now || (now.state === "none" && poll >= MAX_EMPTY_POLLS)) return { ended: "nothing to follow" };
      // GitHub lists jobs in stages, so a result counts once it stayed the same.
      const settled = last?.state === now.state && last.total === now.total;
      last = now;
      if (settled && now.state === "passed") {
        if (tries > 0) await step.run("note-passed", () => note(projectId, "The checks passed after the fix."));
        return { ended: "passed" };
      }
      failed = settled && now.state === "failed";
    }
    if (!failed) return { ended: "the checks took too long" };

    const messageId = await step.run("start-fix", () => startFix(watch));
    if (!messageId) return { ended: "no fix started" };

    for (let poll = 1; poll <= MAX_RUN_POLLS; poll++) {
      await step.sleep(`wait-for-run-${poll}`, RUN_POLL);
      const done = await step.run(`read-run-${poll}`, async () => {
        const message = await convex.query(api.system.getMessageById, { internalKey: requireInternalKey(), messageId });
        return message?.status !== "processing";
      });
      if (done) return await step.run("send-fix", () => sendFix(watch, messageId));
    }
    return { ended: "the run took too long" };
  }
);

/** Says in Source control what became of it. */
const note = (projectId: Id<"projects">, text: string) =>
  convex.mutation(api.githubSync.noteFixFailedChecks, { internalKey: requireInternalKey(), projectId, note: text });

/** The project while it is switched on and its pull request still ends at the commit being followed. */
async function followed({ projectId, number, headSha }: WatchChecksEvent) {
  const project = await convex.query(api.system.getProjectById, { internalKey: requireInternalKey(), projectId });
  const sync = project?.githubSync;
  if (!project?.fixFailedChecks || project.deletingAt !== undefined || project.archivedAt !== undefined || !sync) return null;
  if (sync.pullRequest?.number !== number || sync.pullRequest.headSha !== headSha) return null;
  return { sync, limit: project.fixFailedChecks.tries, syncing: project.exportStatus === "exporting" };
}

/** Asked for in each step: a step's result is stored, so it can't hold a token. */
const github = async ({ projectId, userId }: WatchChecksEvent) =>
  new Octokit({ auth: await requireJobGithubToken({ internalKey: requireInternalKey(), userId, projectId }) });

async function readChecks(watch: WatchChecksEvent) {
  const project = await followed(watch);
  if (!project) return null;
  const { repo } = project.sync;
  const { runs, statuses } = await readCommitChecks(await github(watch), repo, watch.headSha);
  const { state, total } = summarizeChecks(runs, statuses, commitChecksUrl(repo, watch.headSha));
  return { state, total };
}

/** Whether the project holds anything the pull request doesn't. */
async function hasNewWork(octokit: Octokit, repo: string, { projectId, headSha }: WatchChecksEvent) {
  const [owner, name] = repo.split("/");
  return differsFromCommit(octokit, owner, name, headSha, await currentFiles(requireInternalKey(), projectId));
}

/**
 * Sends the fix request; the reply's id, or null when it may not or can't start.
 * Safe to run again: a request an earlier attempt sent shows up as a run.
 */
async function startFix(watch: WatchChecksEvent): Promise<Id<"messages"> | null> {
  const internalKey = requireInternalKey();
  const { projectId, userId, number, headSha, tries } = watch;
  const project = await followed(watch);
  if (!project) return null;
  const stop = async (reason: string) => {
    await note(projectId, reason);
    return null;
  };
  if (tries >= project.limit) {
    return stop(`The checks still fail after ${tries} ${tries === 1 ? "try" : "tries"}. It's your turn.`);
  }

  const { runs, running, conversationId, model } = await convex.query(api.githubSync.fixContext, { internalKey, projectId });
  const octokit = await github(watch);
  // The fix is sent by itself afterwards, so nothing the user is still working on may go with it.
  const newWork = "The checks failed, but the project has work the pull request doesn't. Send or undo it, or press Fix the failed checks.";
  if (running || runs.length > 0 || project.syncing) return stop(newWork);
  if (!conversationId) return stop("The checks failed, but the project has no chat to ask in.");

  const { repo } = project.sync;
  const [owner, name] = repo.split("/");
  const { data: pull } = await octokit.rest.pulls.get({ owner, repo: name, pull_number: number });
  // Never for a fork's commits: their output is written by whoever opened it.
  if (pull.state !== "open" || pull.head.sha !== headSha || pull.head.repo?.id !== pull.base.repo.id) {
    return stop("The checks failed, but the pull request changed on GitHub.");
  }
  if (await hasNewWork(octokit, repo, watch)) return stop(newWork);

  const prompt = await failedChecksPrompt(octokit, { internalKey, projectId, repo, sha: headSha });
  if (!prompt) return stop("The checks failed in a way the agent can't fix. Look at them on GitHub.");
  if (!checkRateLimit(userId, AGENT_MESSAGE_RATE_LIMIT).allowed) {
    return stop("The checks failed, but a lot of runs started at once. Press Fix the failed checks.");
  }
  const response = await sendMessage({ internalKey, userId, conversationId, message: prompt, model, source: "fix" });
  const answer = (await response.json()) as { messageId?: Id<"messages">; error?: string };
  if (!response.ok) return stop(`The checks failed, but no fix was started: ${answer.error}`);
  if (!answer.messageId) return stop("The fix waits in the chat. Send it yourself once it is done.");
  await note(projectId, `The checks failed. The agent is working on a fix (try ${tries + 1} of ${project.limit}).`);
  return answer.messageId;
}

/** Sends the finished fix to the same pull request, if that is all there is to send. */
async function sendFix(watch: WatchChecksEvent, messageId: Id<"messages">) {
  const internalKey = requireInternalKey();
  const { projectId, userId, number, headSha, tries } = watch;
  const stop = async (reason: string) => {
    await note(projectId, reason);
    return { ended: "not sent" };
  };
  const project = await followed(watch);
  if (!project) return { ended: "nothing to follow" };

  const message = await convex.query(api.system.getMessageById, { internalKey, messageId });
  if (message?.status !== "completed" || runVerdict(message) === "errors") {
    return stop("The fix didn't work out, so nothing was sent. The chat says why.");
  }
  const { runs, running } = await convex.query(api.githubSync.fixContext, { internalKey, projectId });
  if (running || project.syncing || runs.some((id) => id !== messageId)) {
    return stop("The fix is ready, but there is other new work in the project. Send it yourself.");
  }
  if (!(await hasNewWork(await github(watch), project.sync.repo, watch))) {
    return stop("The agent changed nothing, so there was nothing to send. The chat says why.");
  }
  await note(projectId, `A fix was sent to the pull request (try ${tries + 1} of ${project.limit}).`);
  await inngest.send({
    // One per commit, however often this step runs.
    id: `fix-${projectId}-${headSha}`,
    name: "github/sync.push",
    data: { projectId, userId, pullRequest: {}, fix: { number, tries: tries + 1 } },
  });
  return { ended: "sent" };
}
