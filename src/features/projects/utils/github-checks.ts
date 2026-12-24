import type { Doc } from "../../../../convex/_generated/dataModel";

type GithubSync = NonNullable<Doc<"projects">["githubSync"]>;

/** The answer of POST /api/github/checks: how GitHub's automatic checks went for one commit. */
export interface GithubChecks {
  /** "running" while any is unfinished, even when others already failed. */
  state: "running" | "passed" | "failed" | "none";
  total: number;
  failedCount: number;
  /** At most MAX_FAILED_CHECKS_LISTED of them. Names are third-party text. */
  failed: { name: string; url: string; reason?: string }[];
}

export const MAX_FAILED_CHECKS_LISTED = 20;
const MAX_NAME_LENGTH = 120;

/** The commit last sent to GitHub, wherever it went. No push goes out while a pull request is open. */
export const lastPushedCommit = ({ pullRequest, syncBranchSha, syncBranchAt, lastSyncedSha, lastSyncedAt }: GithubSync) => {
  if (pullRequest) return { sha: pullRequest.headSha, sentAt: pullRequest.headAt };
  if (syncBranchSha) return { sha: syncBranchSha, sentAt: syncBranchAt ?? lastSyncedAt };
  return { sha: lastSyncedSha, sentAt: lastSyncedAt };
};

/** The commit's own page on GitHub, which lists all its checks. */
export const commitChecksUrl = (repo: string, sha: string) =>
  `https://github.com/${repo}/commit/${sha}/checks`;

const PASSED = new Set(["success", "neutral", "skipped"]);
/** Said beside the name when a check stopped for another reason than failing. */
const REASONS: Record<string, string> = {
  cancelled: "cancelled",
  timed_out: "timed out",
  action_required: "needs action on GitHub",
};

/**
 * One answer from GitHub's two kinds of checks: check runs (Actions and apps)
 * and the older commit statuses. Names and links come from whoever runs the check.
 */
export function summarizeChecks(
  runs: { name: string; status: string; conclusion: string | null; html_url: string | null }[],
  statuses: { context: string; state: string; target_url: string | null }[],
  fallbackUrl: string
): GithubChecks {
  const checks = [
    ...runs.map((run) => ({
      name: run.name,
      url: run.html_url,
      outcome: run.status === "completed" ? run.conclusion ?? "failure" : "pending",
    })),
    ...statuses.map((status) => ({ name: status.context, url: status.target_url, outcome: status.state })),
  ];
  const failed = checks.filter(({ outcome }) => outcome !== "pending" && !PASSED.has(outcome));

  let state: GithubChecks["state"] = "passed";
  if (checks.length === 0) state = "none";
  else if (checks.some(({ outcome }) => outcome === "pending")) state = "running";
  else if (failed.length > 0) state = "failed";

  return {
    state,
    total: checks.length,
    failedCount: failed.length,
    failed: failed.slice(0, MAX_FAILED_CHECKS_LISTED).map(({ name, url, outcome }) => ({
      // Without control and text-direction characters, which could disguise it.
      name: name.replace(/\p{C}/gu, "").trim().slice(0, MAX_NAME_LENGTH) || "Unnamed check",
      // Only a web link may reach an href.
      url: url?.startsWith("https://") ? url : fallbackUrl,
      reason: REASONS[outcome],
    })),
  };
}
