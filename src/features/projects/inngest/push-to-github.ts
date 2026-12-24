import { createHash } from "node:crypto";

import ky from "ky";
import { Octokit, RequestError } from "octokit";
import { NonRetriableError } from "inngest";

import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";
import { inngest } from "@/inngest/client";
import { runVerdict } from "@/features/conversations/run-verdict";
import { requireJobGithubToken } from "@/features/projects/server/github-token";
import { readTransferFiles } from "@/features/projects/server/read-transfer-files";
import { userError, userMessage } from "@/features/projects/server/user-error";
import { getInstructionsExportFile } from "@/features/projects/instructions";
import { getFilePath } from "@/features/sandbox-preview/utils/file-tree";
import { type ScanEnvVar, scanProject } from "@/features/security/scan-project";
import { storedScanEnv } from "@/features/security/server/scan-stored-project";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { isPrivatePath } from "../../../../convex/projectTransfer";
import { GITHUB_SYNC_BRANCH } from "../constants";
import { lastPushedSha } from "../utils/github-checks";
import { PR_TEXT_HOLDS_SECRET, changedFiles, pullRequestBody, pullRequestTitle } from "../pull-request";
import {
  type GithubSync,
  type PreparedPullRequest,
  assertCanOpenPullRequest,
  branchHead,
  explainGithubError,
  isNotThereYet,
  nothingToSend,
  publishPullRequest,
  readGithubSync,
  saveGithubSync,
  settleStoredSync,
} from "../server/github-pull-request";

interface PushToGithubEvent {
  projectId: Id<"projects">;
  userId: string;
  // Set to send the changes to a pull request instead of the linked branch.
  // Title and description are written from the runs when left out.
  pullRequest?: { title?: string; body?: string };
  // The user saw the secret check's findings and chose to continue.
  acknowledged?: boolean;
  // Set when this sends an automatic fix: only to this pull request, and how many were sent.
  fix?: { number: number; tries: number };
  // Set to push only these changed files and keep the rest for later. Not with `pullRequest`.
  paths?: string[];
}

/** Sent after a push to a pull request, for a project that fixes failed checks by itself. */
export const WATCH_CHECKS_EVENT = "github/checks.watch";

/** A file as one commit's tree holds it. Binary files carry a download URL. */
interface SnapshotFile {
  path: string;
  content?: string;
  storageId?: Id<"_storage">;
  storageUrl?: string | null;
}

/**
 * "Push changes" (#343): commits the agent runs since the last sync on top of
 * the linked branch, one commit per run, and moves the branch by fast-forward
 * only. If the branch moved elsewhere, the commits go to GITHUB_SYNC_BRANCH.
 * With `pullRequest`, the same commits go to a branch of their own with a pull
 * request instead, and the linked branch is not written (ADR 0018).
 */
export const pushToGithub = inngest.createFunction(
  {
    id: "push-to-github",
    // Two pushes of one project would build on the same parent.
    concurrency: [{ key: "event.data.projectId", limit: 1 }],
    cancelOn: [
      {
        event: "github/export.cancel",
        if: "event.data.projectId == async.data.projectId",
      },
    ],
    triggers: [{ event: "github/sync.push" }],
    onFailure: async ({ event, error, step }) => {
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      if (!internalKey) return;

      const { projectId } = event.data.event.data as PushToGithubEvent;

      await step.run("set-failed-status", async () => {
        await convex.mutation(api.system.updateExportStatus, {
          internalKey,
          projectId,
          status: "failed",
          error: userMessage(error),
        });
      });
    },
  },
  async ({ event, step }) => {
    const { projectId, userId, pullRequest, acknowledged, fix, paths } = event.data as PushToGithubEvent;

    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) {
      throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
    }

    const githubToken = await requireJobGithubToken({ internalKey, userId, projectId });

    await step.run("set-pushing-status", async () => {
      await convex.mutation(api.system.updateExportStatus, {
        internalKey,
        projectId,
        status: "exporting",
      });
    });

    const octokit = new Octokit({ auth: githubToken });
    let result: { repo: string; branch: string };
    if (pullRequest) {
      // Two steps, so a retry publishes the commit it already made instead of
      // opening a second pull request.
      const prepared = await step.run("build-pull-request", () =>
        buildPullRequest(octokit, internalKey, projectId, { ...pullRequest, acknowledged, onlyUpdate: fix?.number })
      );
      result = await step.run("open-pull-request", () =>
        openPullRequest(octokit, internalKey, projectId, prepared)
      );
    } else {
      // One step: the trees are too big to persist between steps. A retry makes
      // its commits again; the ones a failed attempt left are never referenced.
      result = await step.run("push-commits", () => pushCommits(octokit, internalKey, projectId, paths));
    }

    await step.run("set-completed-status", async () => {
      await convex.mutation(api.system.updateExportStatus, {
        internalKey,
        projectId,
        status: "completed",
        repoUrl: `https://github.com/${result.repo}`,
      });
    });

    if (pullRequest) {
      await step.run("watch-checks", async () => {
        const project = await convex.query(api.system.getProjectById, { internalKey, projectId });
        const sent = project?.githubSync?.pullRequest;
        if (!project?.fixFailedChecks || !sent) return;
        await inngest.send({
          id: `checks-${projectId}-${sent.headSha}`,
          name: WATCH_CHECKS_EVENT,
          data: { projectId, userId, number: sent.number, headSha: sent.headSha, tries: fix?.tries ?? 0 },
        });
      });
    }

    return result;
  }
);

/**
 * What to commit, after finding out what became of an open pull request. The
 * runs' text is safe to send: commit messages and descriptions both use it.
 */
async function readPlan(octokit: Octokit, internalKey: string, projectId: Id<"projects">) {
  const read = async () => {
    const plan = await convex.query(api.system.getGithubPushPlan, { internalKey, projectId });
    if (!plan) {
      throw userError("Project is not linked to a GitHub repository");
    }
    return plan;
  };
  const env = await storedScanEnv(internalKey, projectId);
  const clean = ({ runs, ...plan }: Awaited<ReturnType<typeof read>>) => ({
    ...plan,
    env,
    runs: runs.map(({ prompt, summary, checkpointId, status, mode, steps, stuck }) => ({
      prompt: withoutSecret("Prompt", prompt, env),
      summary: withoutSecret("Summary", summary, env),
      checkpointId,
      // From the summary as recorded: some verdicts are read from its wording.
      verdict: runVerdict({ content: summary, status, mode, steps, stuck }),
    })),
  });
  const plan = await read();
  const sync = plan.githubSync;
  const settled = await settleStoredSync(octokit, internalKey, projectId, sync).catch((error) => {
    throw explainGithubError(error, sync.repo);
  });
  return clean(settled === sync ? plan : await read());
}

type Plan = Awaited<ReturnType<typeof readPlan>>;

/** A commit's tree as the next one is compared with it. */
type BlobMode = "100644" | "100755";
type CommitBase = { tree: string; blobs: Map<string, string>; modes: Map<string, BlobMode> };

/** Binaries already downloaded, by storage id. */
type Binaries = Map<string, { bytes: Buffer; sha: string; uploaded: boolean }>;

export async function readCommitBase(
  octokit: Octokit,
  owner: string,
  repo: string,
  sha: string
): Promise<CommitBase> {
  const { data: commit } = await octokit.rest.git.getCommit({ owner, repo, commit_sha: sha });
  const { data: remoteTree } = await octokit.rest.git.getTree({
    owner,
    repo,
    tree_sha: commit.tree.sha,
    recursive: "true",
  });
  // Missing remote paths cannot be preserved safely from a partial listing.
  if (remoteTree.truncated) {
    throw userError("GitHub returned an incomplete file listing for this repository. No files were pushed. Export this project to a new repository, or reduce the linked repository's file count before retrying.");
  }
  const blobs = new Map<string, string>();
  const modes = new Map<string, BlobMode>();
  for (const item of remoteTree.tree) {
    if (item.type === "blob" && item.path && item.sha) {
      blobs.set(item.path, item.sha);
      if (item.mode === "100644" || item.mode === "100755") modes.set(item.path, item.mode);
    }
  }
  return { tree: commit.tree.sha, blobs, modes };
}

/** What committing `files` on `base` changes, and the resulting path → blob SHA. */
async function diffFiles(base: CommitBase, files: SnapshotFile[], binaries: Binaries) {
  const blobs = new Map([...base.blobs].filter(([path]) => isPrivatePath(path)));
  const modes = new Map([...base.modes].filter(([path]) => isPrivatePath(path)));
  const changes: {
    path: string;
    mode: BlobMode;
    type: "blob";
    content?: string;
    sha?: string | null;
  }[] = [];
  const modeOf = (path: string) => base.modes.get(path) ?? "100644";
  // Binaries the changes point at, which GitHub needs before the tree.
  const uploads = new Set<NonNullable<ReturnType<Binaries["get"]>>>();

  for (const file of files) {
    if (isPrivatePath(file.path)) continue;
    if (file.content !== undefined) {
      const sha = gitBlobSha(Buffer.from(file.content));
      blobs.set(file.path, sha);
      modes.set(file.path, modeOf(file.path));
      if (base.blobs.get(file.path) !== sha) {
        changes.push({ path: file.path, mode: modeOf(file.path), type: "blob", content: file.content });
      }
    } else if (file.storageId && file.storageUrl) {
      // shortcut: each push downloads every binary once to hash it; store
      // the SHA on the file if projects with many large assets get slow.
      let binary = binaries.get(file.storageId);
      if (!binary) {
        const bytes = Buffer.from(await (await ky.get(file.storageUrl)).arrayBuffer());
        binary = { bytes, sha: gitBlobSha(bytes), uploaded: false };
        binaries.set(file.storageId, binary);
      }
      blobs.set(file.path, binary.sha);
      modes.set(file.path, modeOf(file.path));
      if (base.blobs.get(file.path) !== binary.sha) {
        uploads.add(binary);
        changes.push({ path: file.path, mode: modeOf(file.path), type: "blob", sha: binary.sha });
      }
    } else {
      // A blob we can't read: leave the remote copy alone, never delete it.
      const kept = base.blobs.get(file.path);
      if (kept) {
        blobs.set(file.path, kept);
        modes.set(file.path, modeOf(file.path));
      }
    }
  }
  for (const path of base.blobs.keys()) {
    if (!blobs.has(path)) {
      changes.push({ path, mode: modeOf(path), type: "blob", sha: null });
    }
  }
  return { blobs, changes, uploads, modes };
}

/** What `files` would change on the last commit sent, wherever that one went. */
export async function unsentChanges(octokit: Octokit, sync: GithubSync, files: SnapshotFile[]) {
  const [owner, repo] = sync.repo.split("/");
  const base = await readCommitBase(octokit, owner, repo, lastPushedSha(sync));
  const { blobs } = await diffFiles(base, files, new Map());
  return changedFiles(base.blobs, blobs);
}

/** The project with only these paths changed; a path without content keeps the copy on GitHub. */
function onlyPicked(paths: string[], current: SnapshotFile[], base: CommitBase): SnapshotFile[] {
  const picked = new Set(paths);
  return [
    ...current.filter(({ path }) => picked.has(path)),
    ...[...base.blobs.keys()].filter((path) => !picked.has(path)).map((path) => ({ path })),
  ];
}

/**
 * The plan's commits on top of `from`, ending at `current`. Creates them; moves
 * no branch. With `paths`, one commit with only those files.
 */
async function buildCommits(
  octokit: Octokit,
  internalKey: string,
  projectId: Id<"projects">,
  plan: Plan,
  current: SnapshotFile[],
  from: string,
  paths?: string[]
) {
  const { repo: slug } = plan.githubSync;
  const [owner, repo] = slug.split("/");
  // After a push of picked files an earlier run's tree would take them back, and
  // it can have the second repository's folder under another name (ADR 0022).
  const inOne = !!paths || !!plan.githubSync.picked || !!plan.folderRepo;

  // The tree of run i is the checkpoint taken before run i + 1; the last
  // run's is the project as it is now, manual edits included.
  const snapshots: { message: string; files: SnapshotFile[] }[] = [];
  for (const [i, run] of inOne ? [] : plan.runs.entries()) {
    const next = plan.runs[i + 1];
    if (!next) {
      snapshots.push({ message: runMessage(run), files: current });
      break;
    }
    if (plan.more || !next.checkpointId) break;
    snapshots.push({
      message: runMessage(run),
      files: await checkpointFiles(internalKey, projectId, next.checkpointId),
    });
  }

  // History only goes out when every tree in it is complete and clean: the
  // secret check before a push only saw the current files, and a secret an
  // earlier run wrote and a later one removed would still be in history.
  const perRun =
    snapshots.length === plan.runs.length &&
    plan.runs.length > 0 &&
    !snapshots.slice(0, -1).some(({ files }) => holdsSecrets(files, plan.env));

  const base = await readCommitBase(octokit, owner, repo, from);
  const whole = perRun
    ? snapshots
    : [{ message: summaryMessage(plan.runs, plan.more), files: current }];
  const commits = paths ? [{ message: pickedMessage(paths), files: onlyPicked(paths, current, base) }] : whole;
  return createCommits(octokit, slug, from, base, commits);
}

/** Creates these commits on top of `from`, whose tree is `base`. Leaves out one that changes nothing; moves no branch. */
async function createCommits(
  octokit: Octokit,
  slug: string,
  from: string,
  base: CommitBase,
  commits: { message: string; files: SnapshotFile[] }[]
) {
  const [owner, repo] = slug.split("/");
  const original = base.blobs;
  let parent = from;
  const binaries: Binaries = new Map();
  let committed = 0;
  for (const commit of commits) {
    const { blobs, changes, uploads, modes } = await diffFiles(base, commit.files, binaries);
    if (changes.length === 0) continue;

    for (const binary of uploads) {
      if (binary.uploaded) continue;
      await octokit.rest.git.createBlob({
        owner,
        repo,
        content: binary.bytes.toString("base64"),
        encoding: "base64",
      });
      binary.uploaded = true;
    }
    const { data: tree } = await octokit.rest.git.createTree({
      owner,
      repo,
      base_tree: base.tree,
      tree: changes,
    });
    const { data: created } = await octokit.rest.git.createCommit({
      owner,
      repo,
      message: commit.message,
      tree: tree.sha,
      parents: [parent],
    });
    parent = created.sha;
    base = { tree: tree.sha, blobs, modes };
    committed++;
  }

  return { head: parent, committed, files: changedFiles(original, base.blobs) };
}

async function pushCommits(
  octokit: Octokit,
  internalKey: string,
  projectId: Id<"projects">,
  paths?: string[]
) {
  const plan = await readPlan(octokit, internalKey, projectId);
  const sync = plan.githubSync;
  if (sync.pullRequest) {
    // Pushing now would put the changes under review straight on the branch.
    throw userError(
      `Pull request #${sync.pullRequest.number} is still open with your changes. Update it, or merge or close it on GitHub before pushing to ${sync.branch}.`
    );
  }
  const [owner, repo] = sync.repo.split("/");

  try {
    const target = await pushTarget(octokit, owner, repo, sync);
    const current = await currentFiles(internalKey, projectId);
    const { head, committed } = await buildCommits(octokit, internalKey, projectId, plan, current, target.parent, paths);
    if (paths && committed === 0) {
      throw userError("The files you picked have no changes left to push.");
    }
    const picked = paths ? true : undefined;

    if (committed > 0) {
      await moveBranch(octokit, owner, repo, target, head);
    }

    // Skip only when the target branch is not on GitHub yet: saving then would
    // name a sync branch that was never created. An existing branch still needs
    // the new sync time, or runs that ended with no file change stay unpushed.
    if (committed > 0 || target.exists) {
      // shortcut: a crash between moving the branch and saving it here makes the
      // retry see a moved branch and repeat the commits on the sync branch; move
      // both into one idempotent step if that ever shows up.
      await convex.mutation(api.system.setGithubSync, {
        internalKey,
        projectId,
        githubSync:
          target.branch === sync.branch
            ? { repo: sync.repo, branch: sync.branch, lastSyncedSha: head, lastSyncedAt: paths ? sync.lastSyncedAt : plan.planAt, picked }
            : {
                ...sync,
                opening: undefined,
                syncBranchSha: head,
                syncBranchAt: paths ? sync.syncBranchAt ?? sync.lastSyncedAt : plan.planAt,
                picked,
              },
      });
    }

    return { repo: sync.repo, branch: committed > 0 ? target.branch : sync.branch, commits: committed };
  } catch (error) {
    // The branch moved meanwhile: a retry sends the push to the sync branch.
    if (error instanceof RequestError && error.status === 422) throw error;
    throw explainGithubError(error, sync.repo);
  }
}

/**
 * Commits the folder of the project's second repository on top of that
 * repository's branch, by the same rules as any push (ADR 0022).
 */
export async function pushFolder(
  octokit: Octokit,
  internalKey: string,
  projectId: Id<"projects">,
  acknowledged?: boolean
) {
  const linked = await convex.query(api.folderRepo.files, { internalKey, projectId }).catch(refusalForUser);
  if (!linked) throw userError("This project has no second repository to push to.");
  const { sync, folder, files } = linked;
  if (files.length === 0) {
    throw userError(`${folder} has no files, so nothing was sent. A push would delete every file on GitHub.`);
  }
  assertNoSecrets(files, { acknowledged }, await storedScanEnv(internalKey, projectId));
  const [owner, repo] = sync.repo.split("/");

  try {
    const at = Date.now();
    const target = await pushTarget(octokit, owner, repo, sync);
    const base = await readCommitBase(octokit, owner, repo, target.parent);
    const message = `Update from Codenaya\n\nChanges made in ${folder}`;
    const { head, committed } = await createCommits(octokit, sync.repo, target.parent, base, [{ message, files }]);
    if (committed > 0) {
      await moveBranch(octokit, owner, repo, target, head);
      await convex
        .mutation(api.folderRepo.saveSync, {
          internalKey,
          projectId,
          folder,
          expected: sync,
          sync:
            target.branch === sync.branch
              ? { repo: sync.repo, branch: sync.branch, lastSyncedSha: head, lastSyncedAt: at }
              : { ...sync, syncBranchSha: head, syncBranchAt: at },
        })
        .catch(refusalForUser);
    }
    return { repo: sync.repo, branch: target.branch, commits: committed };
  } catch (error) {
    // The branch moved meanwhile: a retry sends the push to the sync branch.
    if (error instanceof RequestError && error.status === 422) throw error;
    throw explainGithubError(error, sync.repo);
  }
}

/**
 * The title and description a new pull request starts with, or the one already
 * open. Creates nothing on GitHub.
 */
export async function draftPullRequest(
  octokit: Octokit,
  internalKey: string,
  projectId: Id<"projects">
) {
  const plan = await readPlan(octokit, internalKey, projectId);
  const sync = plan.githubSync;
  if (sync.pullRequest) {
    const { number, url } = sync.pullRequest;
    return { open: { number, url } };
  }
  const [owner, repo] = sync.repo.split("/");
  try {
    await assertCanOpenPullRequest(octokit, sync);
    const base = await readCommitBase(octokit, owner, repo, sync.syncBranchSha ?? sync.lastSyncedSha);
    const { blobs } = await diffFiles(base, await currentFiles(internalKey, projectId), new Map());
    const files = changedFiles(base.blobs, blobs);
    if (files.length === 0 && !sync.syncBranchSha) throw nothingToSend(sync.branch);
    const facts = { runs: plan.runs, more: plan.more, files, fromSyncBranch: !!sync.syncBranchSha };
    return { title: pullRequestTitle(facts), body: pullRequestBody(facts) };
  } catch (error) {
    throw explainGithubError(error, sync.repo);
  }
}

/** Commits for a new or open pull request. Writes no branch. */
async function buildPullRequest(
  octokit: Octokit,
  internalKey: string,
  projectId: Id<"projects">,
  input: { title?: string; body?: string; acknowledged?: boolean; onlyUpdate?: number }
): Promise<PreparedPullRequest> {
  const plan = await readPlan(octokit, internalKey, projectId);
  const sync = plan.githubSync;
  const record = sync.pullRequest;
  if (input.onlyUpdate && record?.number !== input.onlyUpdate) {
    throw userError(`Pull request #${input.onlyUpdate} is no longer open, so the fix was not sent.`);
  }
  const [owner, repo] = sync.repo.split("/");
  try {
    await assertCanOpenPullRequest(octokit, sync);
    const parent = record?.headSha ?? sync.syncBranchSha ?? sync.lastSyncedSha;
    const current = await currentFiles(internalKey, projectId);
    // Before the commits: GitHub keeps what they hold, on a branch or not.
    assertNoSecrets(current, input, plan.env);
    const { head, committed, files } = await buildCommits(octokit, internalKey, projectId, plan, current, parent);
    // A diverged project may have nothing new and still nothing under review.
    if (committed === 0 && (record || !sync.syncBranchSha)) {
      throw nothingToSend(record ? `Pull request #${record.number}` : sync.branch);
    }

    const facts = { runs: plan.runs, more: plan.more, files, fromSyncBranch: !record && !!sync.syncBranchSha };
    const title = input.title || pullRequestTitle(facts);
    // An update appends its own facts; the description may have been edited.
    const body = (!record && input.body) || pullRequestBody(facts);

    return {
      sync,
      branch: record?.branch ?? `codenaya-pr-${Date.now().toString(36)}`,
      head,
      headAt: plan.planAt,
      title,
      body,
      baseMoved: (await branchHead(octokit, owner, repo, sync.branch)) !== sync.lastSyncedSha,
    };
  } catch (error) {
    throw explainGithubError(error, sync.repo);
  }
}

/**
 * Publishes the prepared commit and records the pull request beside the old
 * sync point. Another push, pull or pull request may have run since the commit
 * was prepared, or since a failed attempt; then this stops.
 */
async function openPullRequest(
  octokit: Octokit,
  internalKey: string,
  projectId: Id<"projects">,
  prepared: PreparedPullRequest
) {
  const { sync, branch, head, headAt, baseMoved } = prepared;
  const sent = { branch, headSha: head, headAt, baseMoved };
  const isOurs = (saved?: { branch: string; headSha: string }) =>
    saved?.branch === branch && saved.headSha === head;

  // An earlier attempt may have saved either of its two states.
  const stored = await readGithubSync(internalKey, projectId);
  if (stored.pullRequest && isOurs(stored.pullRequest)) {
    return { repo: sync.repo, branch, url: stored.pullRequest.url };
  }
  const started = sync.pullRequest ? sync : { ...sync, opening: sent };
  if (!isOurs(stored.opening) && !(await saveGithubSync(internalKey, projectId, started, sync))) {
    throw userError("The project was synced meanwhile. Try again.");
  }

  const pull = await publishPullRequest(octokit, prepared).catch((error) => {
    throw explainGithubError(error, sync.repo);
  });

  const done = { ...sync, opening: undefined, pullRequest: { ...pull, ...sent } };
  if (
    !(await saveGithubSync(internalKey, projectId, done, started)) &&
    // The draft or pull route may have found the new pull request first.
    !isOurs((await readGithubSync(internalKey, projectId)).pullRequest)
  ) {
    throw userError(
      `Pull request #${pull.number} was ${sync.pullRequest ? "updated" : "opened"}, but the project was synced meanwhile, so it is no longer followed here: ${pull.url}`
    );
  }

  return { repo: sync.repo, branch, url: pull.url };
}

/** Whether text we are about to send holds a secret. */
const textHoldsSecret = (content: string, env: ScanEnvVar[]) =>
  // The scan also reports env vars by their name, which says nothing about the text.
  scanProject([{ path: "text.md", content }], env).some(({ file }) => file === "text.md");

/**
 * A run's text for GitHub. Nobody gets to edit it before it is sent, so one
 * holding a secret is left out rather than refused.
 */
const withoutSecret = (what: "Prompt" | "Summary", text: string, env: ScanEnvVar[]) =>
  textHoldsSecret(text, env) ? `${what} left out: it looks like it holds a secret` : text;

/**
 * The secret check for a pull request, run in the job so every caller gets it.
 * Findings in the files or their names can be acknowledged, as for a push; a
 * secret in the user's title or description cannot.
 */
function assertNoSecrets(
  files: SnapshotFile[],
  { title = "", body = "", acknowledged }: { title?: string; body?: string; acknowledged?: boolean },
  env: ScanEnvVar[]
) {
  if (textHoldsSecret(`${title}\n${body}`, env)) {
    throw userError(PR_TEXT_HOLDS_SECRET);
  }
  if (!acknowledged && holdsSecrets(files, env)) {
    throw userError(
      "The secret check found possible secrets in this project, so nothing was sent. Remove them, then try again."
    );
  }
}

/**
 * Where the commits go: the linked branch while it is still where the last
 * sync left it, otherwise GITHUB_SYNC_BRANCH, so nothing on GitHub is lost.
 */
async function pushTarget(octokit: Octokit, owner: string, repo: string, sync: GithubSync) {
  // shortcut: once diverged, pushes keep going to the sync branch until a pull
  // (the next #343 part) moves `lastSyncedSha` to the remote head.
  if (sync.syncBranchSha) {
    const head = await branchHead(octokit, owner, repo, GITHUB_SYNC_BRANCH);
    // Changes made on GitHub would be reverted by our next snapshot.
    if (head && head !== sync.syncBranchSha) {
      throw userError(SYNC_BRANCH_MOVED);
    }
    // Deleted, e.g. after its pull request was merged: recreate it.
    return { branch: GITHUB_SYNC_BRANCH, parent: sync.syncBranchSha, exists: head !== null };
  }
  if ((await branchHead(octokit, owner, repo, sync.branch)) === sync.lastSyncedSha) {
    return { branch: sync.branch, parent: sync.lastSyncedSha, exists: true };
  }
  return { branch: GITHUB_SYNC_BRANCH, parent: sync.lastSyncedSha, exists: false };
}

const SYNC_BRANCH_MOVED =
  `The ${GITHUB_SYNC_BRANCH} branch has commits made on GitHub. ` +
  `Delete the branch (merge its pull request first to keep those changes), then push again.`;

/** Fast-forward only. A branch that moved meanwhile fails the attempt. */
async function moveBranch(
  octokit: Octokit,
  owner: string,
  repo: string,
  target: { branch: string; exists: boolean },
  sha: string
) {
  if (!target.exists) {
    try {
      await octokit.rest.git.createRef({ owner, repo, ref: `refs/heads/${target.branch}`, sha });
      return;
    } catch (error) {
      // Left over from an earlier divergence: fast-forward it below.
      if (!(error instanceof RequestError && error.status === 422) || isNotThereYet(error)) throw error;
    }
  }
  try {
    await octokit.rest.git.updateRef({ owner, repo, ref: `heads/${target.branch}`, sha, force: false });
  } catch (error) {
    // Not a fast-forward. Retrying re-reads the branch: a linked branch that
    // moved sends the push to the sync branch instead.
    if (
      error instanceof RequestError &&
      error.status === 422 &&
      !isNotThereYet(error) &&
      target.branch === GITHUB_SYNC_BRANCH
    ) {
      throw userError(SYNC_BRANCH_MOVED);
    }
    throw error;
  }
}

/** What Convex refuses with a reason (too many files, the second repository's folder is gone) is final. */
export function refusalForUser(error: unknown): never {
  const refusal = getAppError(error);
  throw refusal ? userError(refusal.message) : error;
}

export async function currentFiles(internalKey: string, projectId: Id<"projects">) {
  const files = await readTransferFiles({ internalKey, projectId }).catch(refusalForUser);
  const byId = new Map(files.map((file) => [file._id, file]));
  return await withInstructions(
    internalKey,
    projectId,
    files
      .filter((file) => file.type === "file")
      .map((file) => ({ ...file, path: getFilePath(file, byId) })),
  );
}

/** A checkpoint's files as a push would have sent them then. */
export const checkpointFiles = async (
  internalKey: string,
  projectId: Id<"projects">,
  checkpointId: Id<"checkpoints">,
) =>
  withInstructions(
    internalKey,
    projectId,
    await convex.query(api.system.getCheckpointFilesWithUrls, { internalKey, projectId, checkpointId }),
  );

/** The generated AGENTS.md that export writes, when the project has no file of its own. */
async function withInstructions(
  internalKey: string,
  projectId: Id<"projects">,
  files: SnapshotFile[],
): Promise<SnapshotFile[]> {
  const project = await convex.query(api.system.getProjectById, { internalKey, projectId });
  const extra = getInstructionsExportFile(
    project?.instructions,
    files.filter((file) => file.path).map((file) => file.path),
  );
  return extra ? [...files, extra] : files;
}

/** Whether the files or their names hold a secret. */
const holdsSecrets = (files: SnapshotFile[], env: ScanEnvVar[]) =>
  scanProject(files, env).length > 0 ||
  textHoldsSecret(files.map(({ path }) => path).join("\n"), env);

type PlannedRun = { prompt: string; summary: string };

/** The prompt as the subject, the run's summary as the body. */
export function runMessage({ prompt, summary }: PlannedRun) {
  const subject = prompt.split("\n")[0].trim() || "Agent run in Codenaya";
  return summary.trim() ? `${subject}\n\n${summary.trim()}` : subject;
}

const pickedMessage = (paths: string[]) =>
  paths.length === 1
    ? `Update ${paths[0]}`
    : `Update ${paths.length} files\n\n${paths.map((path) => `- ${path}`).join("\n")}`;

function summaryMessage(runs: PlannedRun[], more: boolean) {
  if (runs.length === 0) return "Manual edits in Codenaya";
  const subjects = runs.map((run) => `- ${runMessage(run).split("\n")[0]}`);
  if (more) subjects.push("- …and more");
  return `Changes from ${more ? "more than " : ""}${runs.length} agent runs in Codenaya\n\n${subjects.join("\n")}`;
}

/** The SHA git gives a blob with these bytes. */
export function gitBlobSha(bytes: Buffer) {
  return createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
}
