"use client";

import { type RefObject, useEffect, useRef, useState } from "react";
import ky, { HTTPError, TimeoutError } from "ky";
import { CircleCheckIcon, CircleDashedIcon, CircleXIcon, ExternalLinkIcon, LoaderIcon, RefreshCwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { Id } from "../../../../convex/_generated/dataModel";
import { GITHUB_NOT_LINKED } from "../constants";
import { commitChecksUrl, type GithubChecks } from "../utils/github-checks";
import { githubReplyMessage } from "../utils/github-reply";
import { FixFailedChecksButton } from "./fix-failed-checks";
import { GithubNotLinkedAlert } from "./github-not-linked-alert";

const POLL_MS = 30_000;
/**
 * GitHub lists checks in stages: a little after the push, and a job only once the
 * jobs it needs are done. So a finished result is final when it stayed the same this long.
 */
const SETTLE_MS = 2 * 60_000;

type Answer = { at: number } & (
  | { checks: GithubChecks; error?: undefined; temporary?: undefined }
  | { checks?: undefined; error: string; notLinked?: boolean; temporary?: boolean }
);

const askGithub = async (projectId: Id<"projects">, sha: string, signal: AbortSignal): Promise<Answer> => {
  try {
    const checks = await ky.post("/api/github/checks", { json: { projectId, sha }, signal }).json<GithubChecks>();
    return { at: Date.now(), checks };
  } catch (error) {
    if (!(error instanceof HTTPError)) {
      return {
        at: Date.now(),
        error: error instanceof TimeoutError
          ? "GitHub is taking too long to answer. Trying again shortly."
          : "Couldn't load the checks. See if you are online.",
        temporary: true,
      };
    }
    // A proxy or a crash can answer with HTML.
    const body = await error.response.json<{ code?: string }>().catch(() => null);
    return {
      at: Date.now(),
      error: githubReplyMessage({
        status: error.response.status,
        body,
        retryAfter: error.response.headers.get("Retry-After"),
        fallback: "Couldn't load the checks.",
      }),
      notLinked: body?.code === GITHUB_NOT_LINKED,
      // GitHub or our host was out of reach. A 500 is our own fault and would repeat.
      temporary: error.response.status > 500,
    };
  }
};

/** True while the element can be seen: not scrolled away, in a collapsed pane, or in a hidden tab. */
const useIsVisible = (ref: RefObject<HTMLElement | null>) => {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    let onScreen = false;
    const update = () => setVisible(onScreen && !document.hidden);
    // `isIntersecting` stays true in a pane collapsed to no width; the ratio does not.
    const observer = new IntersectionObserver((entries) => {
      onScreen = (entries.at(-1)?.intersectionRatio ?? 0) >= 0.01;
      update();
    }, { threshold: 0.01 });
    observer.observe(ref.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [ref]);
  return visible;
};

const plural = (count: number) => `${count} check${count === 1 ? "" : "s"}`;

/**
 * How GitHub's automatic checks went for one pushed commit. Give it the commit
 * as `key`. Asks GitHub only while it can be seen and the result may still change.
 */
export const GithubChecksStatus = ({ projectId, repo, sha, fixable }: {
  projectId: Id<"projects">;
  repo: string;
  sha: string;
  /** The commit is the last one the project sent, so the agent can fix what failed. */
  fixable?: boolean;
}) => {
  const box = useRef<HTMLDivElement>(null);
  const visible = useIsVisible(box);
  // Null until the first answer, and again after "Check again".
  // `since` is when this result was first seen, by the same clock as `at`.
  const [answer, setAnswer] = useState<(Answer & { since: number }) | null>(null);
  const checks = answer?.checks;
  const settling = !!answer && !!checks && answer.at - answer.since < SETTLE_MS;
  const unfinished = !answer || (checks ? checks.state === "running" || settling : answer.temporary);

  useEffect(() => {
    if (!visible || !unfinished) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const next = await askGithub(projectId, sha, controller.signal);
      if (controller.signal.aborted) return;
      const same = answer?.checks && next.checks
        && answer.checks.state === next.checks.state && answer.checks.total === next.checks.total;
      setAnswer({ ...next, since: same ? answer.since : next.at });
    }, answer ? Math.max(0, answer.at + POLL_MS - Date.now()) : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [visible, unfinished, answer, projectId, sha]);

  const row = () => {
    if (!answer) return { icon: <LoaderIcon className="animate-spin text-muted-foreground motion-reduce:animate-none" />, text: "Loading checks…" };
    if (!checks) return { icon: <CircleDashedIcon className="text-muted-foreground" />, text: answer.error };
    switch (checks.state) {
      case "running":
        return {
          icon: <LoaderIcon className="animate-spin text-muted-foreground motion-reduce:animate-none" />,
          text: checks.failedCount ? `Checks are running, ${checks.failedCount} failed so far` : "Checks are running",
        };
      case "passed":
        return { icon: <CircleCheckIcon className="text-success" />, text: checks.total === 1 ? "The check passed" : `All ${plural(checks.total)} passed` };
      case "failed":
        return { icon: <CircleXIcon className="text-destructive" />, text: `${checks.failedCount} of ${plural(checks.total)} failed` };
      case "none":
        return { icon: <CircleDashedIcon className="text-muted-foreground" />, text: settling ? "No checks for this commit so far" : "No checks ran for this commit" };
    }
  };
  const { icon, text } = row();
  const link = "inline-flex max-w-full items-center gap-1 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <div ref={box} className="space-y-1">
      <div className="flex items-start gap-1.5">
        {!(answer?.error && answer.notLinked) && <span aria-hidden="true" className="mt-0.5 [&>svg]:size-3.5">{icon}</span>}
        <div className="min-w-0 flex-1">
          {answer?.error && answer.notLinked
            ? <GithubNotLinkedAlert description={text} />
            : <p role="status" className="break-words leading-relaxed">{text}</p>}
          <p className="text-muted-foreground">
            GitHub checks for{" "}
            <a href={commitChecksUrl(repo, sha)} target="_blank" rel="noopener noreferrer" className={link}>
              <span className="font-mono">{sha.slice(0, 7)}</span><ExternalLinkIcon aria-hidden="true" className="size-3 shrink-0" />
            </a>
          </p>
        </div>
        <Button size="icon-sm" variant="ghost" aria-label="Check again" title="Check again" onClick={() => setAnswer(null)}>
          <RefreshCwIcon aria-hidden="true" className="size-3.5" />
        </Button>
      </div>
      {checks && checks.failed.length > 0 && (
        <ul aria-label="Failed checks" className="space-y-1 pl-5">
          {checks.failed.map(({ name, url, reason }, index) => (
            <li key={index}>
              <a href={url} target="_blank" rel="noopener noreferrer" title={name} className={link}>
                <span className="truncate">{name}</span><ExternalLinkIcon aria-hidden="true" className="size-3 shrink-0" />
              </a>
              {reason && <span className="text-muted-foreground"> {reason}</span>}
            </li>
          ))}
          {checks.failedCount > checks.failed.length && <li className="text-muted-foreground">and {checks.failedCount - checks.failed.length} more on GitHub</li>}
        </ul>
      )}
      {fixable && checks?.state === "failed" && <FixFailedChecksButton projectId={projectId} />}
    </div>
  );
};
