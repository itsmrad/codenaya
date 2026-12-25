/**
 * The GitHub side of a pull request the app opens (ADR 0018). It only ever
 * creates or fast-forwards its own branch: never the linked branch, never a
 * merge, never a force-push.
 */
import { RequestError, type Octokit } from "octokit";

import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";
import { userError } from "./user-error";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { GITHUB_SYNC_BRANCH } from "../constants";
import { PR_BODY_MAX } from "../pull-request";

export type GithubSync = NonNullable<Doc<"projects">["githubSync"]>;

export const nothingToSend = (where: string) =>
  userError(`Nothing to send: ${where} already has these files.`);

/** The branch's head commit, or null when there is no such branch. */
export async function branchHead(octokit: Octokit, owner: string, repo: string, branch: string) {
  try {
    const { data: ref } = await octokit.rest.git.getRef({ owner, repo, ref: `heads/${branch}` });
    return ref.object.sha;
  } catch (error) {
    if (error instanceof RequestError && error.status === 404) return null;
    throw error;
  }
}

/** Saves the sync state unless it is no longer `expected`; false when it isn't. */
export async function saveGithubSync(
  internalKey: string,
  projectId: Id<"projects">,
  githubSync: GithubSync,
  expected: GithubSync
) {
  try {
    await convex.mutation(api.system.setGithubSync, { internalKey, projectId, githubSync, expected });
    return true;
  } catch (error) {
    if (getAppError(error)?.code === "CONFLICT") return false;
    throw error;
  }
}

export async function readGithubSync(internalKey: string, projectId: Id<"projects">) {
  const project = await convex.query(api.system.getProjectById, { internalKey, projectId });
  if (!project?.githubSync) {
    throw userError("Project is not linked to a GitHub repository");
  }
  return project.githubSync;
}

/**
 * Settles the stored sync state and saves the outcome. When something else
 * saved first, that state is read and settled instead. The same object when
 * nothing changed.
 */
export async function settleStoredSync(
  octokit: Octokit,
  internalKey: string,
  projectId: Id<"projects">,
  sync: GithubSync
): Promise<GithubSync> {
  const settled = await settlePullRequest(octokit, sync);
  if (settled === sync || (await saveGithubSync(internalKey, projectId, settled, sync))) return settled;
  return settleStoredSync(octokit, internalKey, projectId, await readGithubSync(internalKey, projectId));
}

/**
 * The sync state once GitHub's answer about the open pull request is known.
 * The same object while there is none or it is still open.
 */
async function settlePullRequest(octokit: Octokit, sync: GithubSync): Promise<GithubSync> {
  const [owner, repo] = sync.repo.split("/");
  const { opening, ...rest } = sync;
  if (opening) {
    const { data } = await octokit.rest.pulls.list({
      owner,
      repo,
      head: `${owner}:${opening.branch}`,
      state: "all",
      per_page: 1,
    });
    // Not there (yet): the job may still be at it, so its note stays.
    if (data.length === 0) return sync;
    sync = { ...rest, pullRequest: { number: data[0].number, url: data[0].html_url, ...opening } };
  }
  const record = sync.pullRequest;
  if (!record) return sync;
  const { data: pull } = await octokit.rest.pulls.get({ owner, repo, pull_number: record.number });
  if (pull.state === "open") return sync;

  const unmerged = { ...sync, pullRequest: undefined };
  // Closed, or merged somewhere else: the linked branch has none of it.
  if (!pull.merged || pull.base.ref !== sync.branch) return unmerged;

  // The merge result is our baseline only if it holds exactly what we sent.
  // Otherwise it also has commits the project lacks, so stay on our own head:
  // the next push then goes beside the linked branch, never over it.
  const tree = async (sha: string) =>
    (await octokit.rest.git.getCommit({ owner, repo, commit_sha: sha })).data.tree.sha;
  const merged = pull.merge_commit_sha;
  const exact = merged && (await tree(merged)) === (await tree(record.headSha)) ? merged : null;
  return {
    repo: sync.repo,
    branch: sync.branch,
    lastSyncedSha: exact ?? record.headSha,
    lastSyncedAt: record.headAt,
    // Runs since then can still be ones to send in one commit.
    ...(sync.picked ? { picked: true } : {}),
  };
}

/** Reads a repository, and refuses one the user can't push to. */
export async function readWritableRepo(octokit: Octokit, slug: string) {
  const [owner, repo] = slug.split("/");
  const { data } = await octokit.rest.repos.get({ owner, repo });
  if (data.archived) {
    throw userError(
      `${slug} is archived, so GitHub won't accept changes. Unarchive it on GitHub, then try again.`
    );
  }
  if (data.permissions && !data.permissions.push) {
    throw userError(
      `Your GitHub account can't write to ${slug}. Ask for write access, then try again.`
    );
  }
  return data;
}

/** Refuses up front what would otherwise fail halfway, with the reason. */
export async function assertCanOpenPullRequest(octokit: Octokit, sync: GithubSync) {
  const [owner, repo] = sync.repo.split("/");
  await readWritableRepo(octokit, sync.repo);
  if ((await branchHead(octokit, owner, repo, sync.branch)) === null) {
    throw userError(
      `The ${sync.branch} branch no longer exists on ${sync.repo}, so there is nothing to open a pull request against.`
    );
  }
  // Pushes of a diverged project may already be under review from that branch.
  if (!sync.pullRequest && sync.syncBranchSha) {
    const open = await findOpenPullRequest(octokit, owner, repo, GITHUB_SYNC_BRANCH, sync.branch);
    if (open) {
      throw userError(
        `A pull request from ${GITHUB_SYNC_BRANCH} already exists: ${open.html_url}. Use Push changes to add to it, or merge or close it first.`
      );
    }
  }
}

async function findOpenPullRequest(
  octokit: Octokit,
  owner: string,
  repo: string,
  branch: string,
  base: string
) {
  const { data } = await octokit.rest.pulls.list({
    owner,
    repo,
    head: `${owner}:${branch}`,
    base,
    state: "open",
    per_page: 1,
  });
  return data.at(0) ?? null;
}

/** A commit ready to go out, as the job's build step leaves it. */
export interface PreparedPullRequest {
  sync: GithubSync;
  /** The pull request's branch, and the commit to put it on. */
  branch: string;
  head: string;
  headAt: number;
  title: string;
  /** The whole description when opening; the added section when updating. */
  body: string;
  baseMoved: boolean;
}

/**
 * Puts the prepared commit on its branch and opens or updates the pull
 * request. Safe to run twice: each write first checks whether it happened.
 */
export async function publishPullRequest(octokit: Octokit, prepared: PreparedPullRequest) {
  const { sync, branch, head, title, body } = prepared;
  const [owner, repo] = sync.repo.split("/");
  const record = sync.pullRequest;

  await moveOwnBranch(octokit, owner, repo, prepared);

  if (record) {
    const { data: pull } = await octokit.rest.pulls.get({ owner, repo, pull_number: record.number });
    if (pull.state !== "open") {
      throw userError(
        `Pull request #${record.number} was closed while sending. Try again to open a new one.`
      );
    }
    // Added below, so edits made to the description on GitHub are kept.
    const marker = `<!-- sent ${head} -->`;
    const next = `${pull.body ?? ""}\n\n${marker}\n${body}`;
    if (!pull.body?.includes(marker) && next.length <= PR_BODY_MAX) {
      await octokit.rest.pulls.update({ owner, repo, pull_number: record.number, body: next });
    }
    return { number: record.number, url: record.url };
  }

  try {
    const { data } = await octokit.rest.pulls.create({
      owner,
      repo,
      title,
      body,
      head: branch,
      base: sync.branch,
    });
    return { number: data.number, url: data.html_url };
  } catch (error) {
    if (!(error instanceof RequestError && error.status === 422)) throw error;
    if (/no commits between/i.test(error.message)) throw nothingToSend(sync.branch);
    // An earlier attempt opened it and stopped before saving it.
    const open = await findOpenPullRequest(octokit, owner, repo, branch, sync.branch);
    if (!open) throw error;
    return { number: open.number, url: open.html_url };
  }
}

/** Creates or fast-forwards the pull request's branch, and no other. */
async function moveOwnBranch(
  octokit: Octokit,
  owner: string,
  repo: string,
  { sync, branch, head }: PreparedPullRequest
) {
  const record = sync.pullRequest;
  const current = await branchHead(octokit, owner, repo, branch);
  if (current === head) return;

  if (!record) {
    const taken = userError(
      `The branch name ${branch} is already taken on GitHub. Try again to use a new one.`
    );
    if (current !== null) throw taken;
    try {
      await octokit.rest.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: head });
    } catch (error) {
      if (error instanceof RequestError && /already exists/i.test(error.message)) throw taken;
      throw error;
    }
    return;
  }

  const moved = userError(
    `The ${branch} branch has commits made on GitHub. Merge or close pull request #${record.number}, pull, then try again.`
  );
  if (current !== record.headSha) throw moved;
  try {
    await octokit.rest.git.updateRef({ owner, repo, ref: `heads/${branch}`, sha: head, force: false });
  } catch (error) {
    if (error instanceof RequestError && /fast.forward/i.test(error.message)) throw moved;
    throw error;
  }
}

/**
 * GitHub can say this of a commit it has only just been given, so the same
 * request may pass a moment later.
 */
export const isNotThereYet = (error: unknown) =>
  error instanceof RequestError && error.status === 422 && /does not exist/i.test(error.message);

/**
 * A GitHub refusal as a final error written for the user. Anything else, such
 * as a rate limit or an outage, is returned as it was so it can be retried.
 */
export function explainGithubError(error: unknown, repo: string): unknown {
  if (!(error instanceof RequestError) || isNotThereYet(error)) return error;
  const final = (message: string) => userError(message);

  if (error.status === 401) {
    return final("GitHub rejected your sign-in. Reconnect GitHub in your account settings.");
  }
  if (error.status === 404) {
    return final(
      `${repo} wasn't found on GitHub. It may have been renamed or deleted, or your account lost access.`
    );
  }
  // GitHub understood the request and said no; the same one again won't pass.
  if (error.status === 422) {
    return final(
      `GitHub refused these changes on ${repo}. Check the repository's rules for branches and pull requests, then try again.`
    );
  }
  if (error.status !== 403 || error.response?.headers["x-ratelimit-remaining"] === "0") {
    return error;
  }
  if (/rate limit/i.test(error.message)) return error;
  if (/OAuth App access restrictions/i.test(error.message)) {
    return final(
      `The organization that owns ${repo} restricts third-party apps. Ask an owner to approve this app in the organization's GitHub settings, then try again.`
    );
  }
  if (/archived/i.test(error.message)) {
    return final(`${repo} is archived, so GitHub won't accept changes. Unarchive it, then try again.`);
  }
  return final(
    `GitHub didn't allow this on ${repo}. Check that your account can write to it and open pull requests, or reconnect GitHub in your account settings.`
  );
}
