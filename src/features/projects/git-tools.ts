import type { FileChange } from "./pull-request";
import type { GithubFileChange } from "./utils/github-files";

/** The answer of POST /api/github/changes: files that differ from the last commit sent. */
export interface UnsentFiles {
  /** At most MAX_PICKED_FILES of them. */
  files: FileChange[];
  total: number;
}

/** The answer of POST /api/github/branches. */
export interface BranchList {
  current: string;
  branches: string[];
  /** Set when GitHub has more branches than the ones listed. */
  truncated: boolean;
}

export interface CommitRow {
  sha: string;
  title: string;
  author: string;
  at: string | null;
}

/** The answer of POST /api/github/commits: the linked branch's commits, newest first. */
export interface CommitList {
  commits: CommitRow[];
  more: boolean;
}

/** The same route's answer for one commit. */
export interface CommitDetails {
  message: string;
  url: string;
  files: GithubFileChange[];
  total: number;
}
