/**
 * A GitHub pull request as the app shows it, and what can be done with it
 * there. Shared by the routes and the dialog, so it stays pure.
 */
import { z } from "zod";

import type { GithubFileChange } from "./utils/github-files";

/** GitHub's own limit on a comment. */
export const COMMENT_MAX = 65_536;
const MERGE_METHODS = ["merge", "squash", "rebase"] as const;
export type MergeMethod = (typeof MERGE_METHODS)[number];

export interface PullComment {
  id: string;
  author: string;
  /** Plain text: GitHub has already taken the markup out. */
  body: string;
  /** ISO time. */
  at: string;
  /** Set for a review that approves or asks for changes. */
  verdict?: "approved" | "changes_requested";
}

/** Comments on one place in the changes. */
export interface PullThread {
  id: string;
  path: string;
  line: number | null;
  resolved: boolean;
  /** The comment an answer goes to; null when GitHub names none. */
  replyTo: number | null;
  comments: PullComment[];
  /** There are later comments than the ones listed. */
  more: boolean;
}

export interface PullRequestDetails {
  number: number;
  title: string;
  url: string;
  body: string;
  state: "open" | "closed" | "merged";
  base: string;
  branch: string;
  headSha: string;
  author: string;
  /** GitHub refuses an approval by the person who opened it. */
  byViewer: boolean;
  commits: number;
  /** All of them; `files` may hold fewer. */
  changedFiles: number;
  review: "approved" | "changes_requested" | "review_required" | null;
  merge: "ready" | "unstable" | "conflicts" | "behind" | "blocked" | "draft" | "checking";
  /** How GitHub will merge it: this repository allows it, and the user chose it last. */
  method: MergeMethod;
  /** Whether GitHub is set to merge it once everything required has passed. */
  autoMerge: boolean;
  canChangeAutoMerge: boolean;
  comments: PullComment[];
  threads: PullThread[];
  /** There are earlier comments than the ones listed. */
  more: boolean;
  files: GithubFileChange[];
}

/** The answer of POST /api/github/pull-request. */
export interface PullRequestView {
  /** The repository's open pull requests, at most MAX_OPEN_LISTED. */
  open: { number: number; title: string }[];
  pull: PullRequestDetails | null;
}

/** `headSha` and `base` are what the user saw, so nothing newer is approved or merged. */
const seen = { headSha: z.string().regex(/^[0-9a-f]{40}$/), base: z.string().min(1).max(255) };

export const pullRequestActionSchema = z.object({
  projectId: z.string(),
  number: z.number().int().positive(),
  action: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("comment"),
      body: z.string().trim().min(1).max(COMMENT_MAX),
      replyTo: z.number().int().positive().optional(),
    }),
    z.object({ type: z.literal("approve"), ...seen }),
    z.object({ type: z.literal("merge"), ...seen, method: z.enum(MERGE_METHODS) }),
    z.object({ type: z.literal("autoMerge"), ...seen, method: z.enum(MERGE_METHODS) }),
    z.object({ type: z.literal("cancelAutoMerge") }),
  ]),
});
export type PullRequestAction = z.infer<typeof pullRequestActionSchema>["action"];

/** Whether it can be merged now, and the sentence that says why or why not. */
export function mergeStatus({ state, merge, base }: Pick<PullRequestDetails, "state" | "merge" | "base">) {
  if (state === "merged") return { can: false, text: `Merged into ${base}.` };
  if (state === "closed") return { can: false, text: "Closed without merging." };
  switch (merge) {
    case "ready":
      return { can: true, text: `Ready to merge into ${base}.` };
    case "unstable":
      return { can: true, text: `It can be merged into ${base}, but not every check has passed.` };
    case "conflicts":
      return { can: false, text: `It conflicts with ${base}. Resolve the conflicts on GitHub first.` };
    case "behind":
      return { can: false, text: `${base} has newer commits. Update the branch on GitHub first.` };
    case "blocked":
      return { can: false, text: `The rules of ${base} aren't met yet, such as a review or a check.` };
    case "draft":
      return { can: false, text: "It is a draft. Mark it as ready for review on GitHub first." };
    case "checking":
      return { can: false, text: "GitHub is still working out whether it can be merged. Refresh in a moment." };
  }
}

export const MERGE_METHOD_TEXT: Record<MergeMethod, string> = {
  merge: "with a merge commit",
  squash: "squashed into one commit",
  rebase: "rebased, commit by commit",
};
