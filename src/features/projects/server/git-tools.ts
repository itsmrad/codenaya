/** Branches, commits and single files of a project's linked repository. */
import { isBinaryFile } from "isbinaryfile";
import { type Octokit, RequestError } from "octokit";

import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";
import { uploadBlob } from "@/lib/upload-blob";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { GITHUB_SYNC_BRANCH } from "../constants";
import type { CommitDetails, CommitList } from "../git-tools";
import { MAX_TEXT_FILE_BYTES } from "../inngest/import-github-repo";
import { readCommitBase } from "../inngest/push-to-github";
import { fileChanges, visibleText } from "../utils/github-files";
import { lastPushedSha } from "../utils/github-checks";
import { textFromUtf8Bytes } from "../utf8-text";
import { type GithubSync, isNotThereYet, saveGithubSync } from "./github-pull-request";
import { userError } from "./user-error";

const COMMITS_PER_PAGE = 30;
const MAX_COMMIT_FILES = 100;
const MAX_TITLE = 200;
const MAX_MESSAGE = 5_000;

const pullRequestOpen = (sync: GithubSync) =>
  sync.pullRequest &&
  `Pull request #${sync.pullRequest.number} is still open with your changes. Merge or close it first.`;

/** Why the project can't switch to another branch, or undefined when it can. */
export const switchBlock = (sync: GithubSync) =>
  pullRequestOpen(sync) ??
  (sync.syncBranchSha
    ? `Your changes are on ${GITHUB_SYNC_BRANCH}, not on ${sync.branch} yet. Create a branch for them, or merge them on GitHub and pull.`
    : undefined);

/** Why files that aren't on GitHub stop a switch, or undefined when there are none. */
export const unsentWork = ({ length }: unknown[]) =>
  length > 0
    ? `${length} changed ${length === 1 ? "file isn't" : "files aren't"} on GitHub yet. Push first, or create a new branch: your changes come along.`
    : undefined;

/**
 * Makes a branch at the last commit sent and links the project to it. No file
 * here changes, so work that isn't pushed yet comes along.
 */
export async function createBranch(
  octokit: Octokit,
  internalKey: string,
  projectId: Id<"projects">,
  sync: GithubSync,
  name: string
) {
  const open = pullRequestOpen(sync);
  if (open) throw userError(open);
  const [owner, repo] = sync.repo.split("/");
  const sha = lastPushedSha(sync);
  try {
    await octokit.rest.git.createRef({ owner, repo, ref: `refs/heads/${name}`, sha });
  } catch (error) {
    if (error instanceof RequestError && error.status === 422 && /already exists/i.test(error.message)) {
      throw userError(`${name} already exists on GitHub. Choose another name, or switch to it.`);
    }
    if (isNotThereYet(error)) {
      throw userError("The last commit you sent is no longer on GitHub. Push or pull first.");
    }
    throw error;
  }
  const linked = {
    repo: sync.repo,
    branch: name,
    lastSyncedSha: sha,
    lastSyncedAt: sync.syncBranchAt ?? sync.lastSyncedAt,
    picked: sync.picked,
  };
  if (!(await saveGithubSync(internalKey, projectId, linked, sync))) {
    throw userError(`${name} was created on GitHub, but the project was synced meanwhile. Switch to it instead.`);
  }
}

/** A page of the linked branch's commits, newest first. */
export async function listCommits(octokit: Octokit, sync: GithubSync, page: number): Promise<CommitList> {
  const [owner, repo] = sync.repo.split("/");
  const { data } = await octokit.rest.repos.listCommits({
    owner,
    repo,
    sha: sync.branch,
    per_page: COMMITS_PER_PAGE,
    page,
  });
  return {
    commits: data.map(({ sha, commit, author }) => ({
      sha,
      title: visibleText(commit.message.split("\n")[0]).trim().slice(0, MAX_TITLE) || "No message",
      author: author?.login ?? (visibleText(commit.author?.name ?? "").trim() || "Unknown"),
      at: commit.committer?.date ?? null,
    })),
    more: data.length === COMMITS_PER_PAGE,
  };
}

/** One commit with what it changed. */
export async function readCommit(octokit: Octokit, sync: GithubSync, sha: string): Promise<CommitDetails> {
  const [owner, repo] = sync.repo.split("/");
  const { data } = await octokit.rest.repos.getCommit({ owner, repo, ref: sha });
  const files = data.files ?? [];
  return {
    message: visibleText(data.commit.message).slice(0, MAX_MESSAGE),
    url: data.html_url,
    files: fileChanges(files.slice(0, MAX_COMMIT_FILES)),
    total: files.length,
  };
}

/** Puts one file back as the last commit sent has it. A checkpoint is saved first. */
export async function discardChange(
  octokit: Octokit,
  internalKey: string,
  projectId: Id<"projects">,
  sync: GithubSync,
  path: string
) {
  const [owner, repo] = sync.repo.split("/");
  const base = await readCommitBase(octokit, owner, repo, lastPushedSha(sync));
  const sha = base.blobs.get(path);
  let file: { content?: string; storageId?: Id<"_storage"> } | undefined;
  if (sha) {
    if (!base.modes.has(path)) throw userError(`${path} is a link on GitHub, which a project can't hold.`);
    const { data: blob } = await octokit.rest.git.getBlob({ owner, repo, file_sha: sha });
    const bytes = Buffer.from(blob.content, "base64");
    const text = (await isBinaryFile(bytes)) ? null : textFromUtf8Bytes(bytes);
    if (text !== null && bytes.length > MAX_TEXT_FILE_BYTES) {
      throw userError(`${path} is over ${MAX_TEXT_FILE_BYTES / 1024} KB on GitHub, too large to put back.`);
    }
    // shortcut: a blob uploaded for a change that is then refused is never freed, as in a pull.
    file = text === null ? { storageId: await uploadBlob(internalKey, bytes) } : { content: text };
  }
  await convex
    .mutation(api.githubSync.discardFileChange, { internalKey, projectId, path, file })
    .catch((error) => {
      const refusal = getAppError(error);
      throw refusal ? userError(refusal.message) : error;
    });
}
