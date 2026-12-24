/**
 * The text of a pull request the app opens (ADR 0018). It states only what we
 * have recorded: the runs, the files, and each run's own build check.
 */
import type { runVerdict } from "@/features/conversations/run-verdict";

import { GITHUB_SYNC_BRANCH } from "./constants";

/** GitHub's limits on a pull request's title and body. */
export const PR_TITLE_MAX = 256;
export const PR_BODY_MAX = 65_536;
const MAX_LISTED_FILES = 100;

export const PR_TEXT_HOLDS_SECRET =
  "The pull request title or description contains what looks like a secret. Remove it, then try again.";

export type RunVerdict = NonNullable<ReturnType<typeof runVerdict>>;

export interface FileChange {
  path: string;
  change: "added" | "changed" | "removed";
}

export interface PullRequestFacts {
  runs: { prompt: string; verdict: RunVerdict | null }[];
  /** There are runs past the ones listed. */
  more: boolean;
  files: FileChange[];
  /** Built on GITHUB_SYNC_BRANCH, whose earlier commits are not listed. */
  fromSyncBranch: boolean;
}

/** The build check as recorded during the run; "verified" is the only pass. */
const CHECKS: Record<RunVerdict, string> = {
  verified: "build check passed during the run",
  unverified: "no passing build check",
  errors: "ended with unresolved errors",
  "no-changes": "no file changes",
};

/**
 * A backslash before anything Markdown reads as markup. GitHub looks for
 * mentions and references after that, so those get a zero-width space inside.
 */
const plain = (text: string) =>
  text.replace(/[\\`*_[\]<>|~]/g, "\\$&").replace(/[@#]/g, "$&\u200b");
const subject = (prompt: string) => prompt.split("\n")[0].trim() || "Agent run in Codenaya";

export function pullRequestTitle({ runs, more }: Pick<PullRequestFacts, "runs" | "more">) {
  if (runs.length === 0) return "Manual edits from Codenaya";
  if (runs.length === 1 && !more) return subject(runs[0].prompt).slice(0, 72);
  return `${more ? "More than " : ""}${runs.length} agent runs from Codenaya`;
}

export function pullRequestBody({ runs, more, files, fromSyncBranch }: PullRequestFacts) {
  const lines = ["## Agent runs", ""];
  if (runs.length === 0) lines.push("None: these changes were made by hand.");
  for (const { prompt, verdict } of runs) {
    const check = verdict ? CHECKS[verdict] : "no build check result recorded";
    lines.push(`- ${plain(subject(prompt).slice(0, 200))} (${check})`);
  }
  if (more) lines.push("- …and more");
  if (fromSyncBranch) {
    lines.push("", `Also includes the commits already on ${GITHUB_SYNC_BRANCH}, not listed here.`);
  }
  lines.push("", `## Files changed (${files.length})`, "");
  for (const { path, change } of files.slice(0, MAX_LISTED_FILES)) {
    lines.push(`- ${change} \`${path.replace(/`/g, "'")}\``);
  }
  if (files.length > MAX_LISTED_FILES) lines.push(`- …and ${files.length - MAX_LISTED_FILES} more`);
  lines.push(
    "",
    "Build check results are what each agent run recorded. Nothing was run again for this pull request, and edits made by hand were not checked.",
  );
  return lines.join("\n");
}

/** How `after` differs from `before`, both path → blob SHA. */
export function changedFiles(before: Map<string, string>, after: Map<string, string>): FileChange[] {
  const files: FileChange[] = [];
  for (const [path, sha] of after) {
    const old = before.get(path);
    if (old !== sha) files.push({ path, change: old === undefined ? "added" : "changed" });
  }
  for (const path of before.keys()) {
    if (!after.has(path)) files.push({ path, change: "removed" });
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
