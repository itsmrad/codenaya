import { NonRetriableError } from "inngest";
import { Octokit, RequestError } from "octokit";

import { readCommitChecks } from "@/features/projects/server/github-checks";
import { getGithubToken } from "@/features/projects/server/github-token";
import { commitChecksUrl, summarizeChecks } from "@/features/projects/utils/github-checks";
import { HostingFailure } from "@/features/share/server/hosting-route";
import { refreshSite } from "@/features/share/server/publish-site";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CHECKS_APPEAR_MS, CHECKS_SETTLE_MS, nextLookIn, type WaitTarget } from "../chat-waits";

/** `mayChange`: only final once it stayed the same for `CHECKS_SETTLE_MS`. */
interface Report { report: string; url?: string; mayChange?: true }
/** What a look found that may still change, and since when. */
interface Found { report: string; since: number }
interface Wait { projectId: Id<"projects">; ownerId: string; startedAt: number; eventCame: boolean; gone: boolean }

async function lookAtSite(internalKey: string, { projectId, ownerId: userId }: Wait): Promise<Report | null> {
  const caller = { internalKey, userId, projectId };
  try {
    await refreshSite(caller);
  } catch (error) {
    if (!(error instanceof HostingFailure && error.code === "not_connected")) throw error;
    return { report: "The hosting account was disconnected, so I can't see how the publish went." };
  }
  const { site } = await convex.query(api.hosting.getForServer, caller);
  if (!site) return { report: "The published site is gone, so there is nothing to wait for." };
  if (site.state === "ready") return { report: "The published site is ready.", url: site.live?.address };
  if (site.state === "failed") return { report: "Publishing failed.", url: site.logUrl };
  return null;
}

async function lookAtChecks(
  { repo, sha }: Extract<WaitTarget, { kind: "github_checks" }>, { ownerId, startedAt }: Wait,
): Promise<Report | null> {
  const url = commitChecksUrl(repo, sha);
  const token = await getGithubToken(ownerId);
  if (!token) return { report: "GitHub was disconnected, so I can't read the checks." };
  // By default Octokit waits out a rate limit, up to an hour, before it answers.
  const octokit = new Octokit({ auth: token, throttle: { enabled: false }, retry: { enabled: false } });
  try {
    const { runs, statuses } = await readCommitChecks(octokit, repo, sha);
    // Their names are somebody else's text, and a later run reads the report: only counts go in.
    const { state, total, failedCount } = summarizeChecks(runs, statuses, url);
    if (state === "passed") return { report: `GitHub's checks passed (${total}).`, url, mayChange: true };
    if (state === "failed") return { report: `${failedCount} of ${total} GitHub checks didn't pass.`, url };
    if (state === "none" && Date.now() - startedAt > CHECKS_APPEAR_MS) return { report: "GitHub runs no checks for this commit.", url };
    return null;
  } catch (error) {
    // 403 can also be a rate limit, which passes.
    if (!(error instanceof RequestError && [401, 404, 422].includes(error.status))) throw error;
    return { report: "GitHub doesn't let me read these checks any more.", url };
  }
}

const look = async (internalKey: string, target: WaitTarget, wait: Wait) => {
  switch (target.kind) {
    case "publish":
      return lookAtSite(internalKey, wait);
    case "github_checks":
      return lookAtChecks(target, wait);
    case "bot_event":
      if (wait.eventCame) return { report: `An event came in at the web address of ${target.botName}. The bots page shows it.` };
      return wait.gone ? { report: `${target.botName} or its web address was deleted, so there is nothing to wait for.` } : null;
  }
};

/**
 * Waits for what a chat's agent promised to tell about (ADR 0023): looks now
 * and then, asleep in between, and reports once. No model runs here.
 */
export const watchForChat = inngest.createFunction(
  {
    id: "watch-for-chat",
    triggers: [{ event: "chat/wait-started" }],
    onFailure: async ({ event, step }) => {
      const { waitId } = event.data.event.data as { waitId: Id<"chatWaits"> };
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      if (!internalKey) return;
      await step.run("end-wait", () => convex.mutation(api.chatWaits.end, {
        internalKey, waitId, report: "Something went wrong on our side, so I stopped waiting. Ask again to go on.",
      }));
    },
  },
  async ({ event, step }) => {
    const { waitId } = event.data as { waitId: Id<"chatWaits"> };
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not set");
    const args = { internalKey, waitId };

    let before: Found | undefined;
    for (let looks = 0; ; looks += 1) {
      const next = await step.run(`look-${looks}`, async (): Promise<{ pause: number; before?: Found } | null> => {
        const wait = await convex.query(api.chatWaits.forLook, args);
        // Stopped, or deleted with its project.
        if (!wait) return null;
        const { target, until, startedAt } = wait;
        const found = await look(internalKey, target, wait).catch((error: unknown) => {
          // An outage over there: the next look may work.
          console.error("[waits] a look failed", { waitId, kind: target.kind }, error);
          return null;
        });
        const now = Date.now();
        if (now < until) {
          if (!found) return { pause: nextLookIn({ startedAt, until }, now) };
          const since = before?.report === found.report ? before.since : now;
          if (found.mayChange && now - since < CHECKS_SETTLE_MS) return { pause: 60, before: { report: found.report, since } };
        }
        const { report, url } = found ?? { report: "The time is up and it hasn't happened, so I stopped waiting." };
        await convex.mutation(api.chatWaits.end, { ...args, report, url });
        return null;
      });
      if (!next) return;
      before = next.before;
      await step.sleep(`sleep-${looks}`, `${next.pause}s`);
    }
  },
);
