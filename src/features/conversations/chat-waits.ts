/**
 * What the agent can wait for on a chat's behalf ("tell me when"), and its limits.
 *
 * Plain TS, so Convex and the UI enforce the same rules. Import by relative path
 * only: the mobile typecheck compiles convex/, where "@/" is another folder.
 */
import type { Doc } from "../../../convex/_generated/dataModel";

export type WaitTarget = Doc<"chatWaits">["target"];

export const DEFAULT_WAIT_MINUTES = 60;
export const MAX_WAIT_MINUTES = 24 * 60;
export const MAX_WAITS_PER_OWNER = 5;
/** GitHub starts a commit's checks a moment after the push; after this long without one there are none. */
export const CHECKS_APPEAR_MS = 10 * 60_000;

/** GitHub lists a job only once the jobs it needs are done, so "passed" is final when it stayed the same this long. */
export const CHECKS_SETTLE_MS = 2 * 60_000;

/** What is waited for, after "Waiting for". */
export const describeWait = (target: WaitTarget) => {
  switch (target.kind) {
    case "publish":
      return "the published site to be ready";
    case "github_checks":
      return `GitHub's checks of ${target.repo}, commit ${target.sha.slice(0, 7)}`;
    case "bot_event":
      return `an event at the web address of ${target.botName}`;
  }
};

const MINUTE = 60_000;

/** Seconds until the next look: often at first, when most of it ends, and never past the end. */
export const nextLookIn = ({ startedAt, until }: { startedAt: number; until: number }, now: number) => {
  const waited = now - startedAt;
  const pause = waited < 15 * MINUTE ? MINUTE : waited < 120 * MINUTE ? 5 * MINUTE : 15 * MINUTE;
  return Math.max(1, Math.ceil(Math.min(pause, until - now) / 1000));
};
