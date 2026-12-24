import { isBinaryFile } from "isbinaryfile";
import { Octokit } from "octokit";
import { NonRetriableError } from "inngest";

import { convex } from "@/lib/convex-client";
import { uploadBlob } from "@/lib/upload-blob";
import { inngest } from "@/inngest/client";
import { requireJobGithubToken } from "@/features/projects/server/github-token";
import { userError, userMessage } from "@/features/projects/server/user-error";
import { type RepoArchive, readRepoArchive } from "@/features/projects/server/github-archive";
import { buildFilePaths, planFolderCreation } from "@/features/projects/utils/github-tree";
import { folderRepoPath, isInside, isPrivatePath } from "../../../../convex/projectTransfer";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { TreeEntry } from "../../../../convex/checkpoints";
import { textFromUtf8Bytes } from "../utf8-text";
import { MAX_TEXT_FILE_BYTES, chunkFiles } from "./import-github-repo";
import { checkpointFiles, currentFiles, gitBlobSha, refusalForUser, unsentChanges } from "./push-to-github";
import { switchBlock, unsentWork } from "../server/git-tools";

// Matches MAX_CHECKPOINT_FILES (convex/checkpoints.ts): a bigger project gets
// no checkpoint, so its pull couldn't be undone.
const MAX_PULL_ENTRIES = 2000;

interface PullFromGithubEvent {
  projectId: Id<"projects">;
  userId: string;
  // The remote head the route checked, so the pull applies what the user saw.
  sha: string;
  // Set to switch the project to this branch, whose head `sha` is.
  branch?: string;
}

/**
 * "Pull from GitHub" (#343): checkpoints the project, then writes the linked
 * branch's tree over it in batches and deletes what the tree doesn't have.
 * Restoring the "Before pull" checkpoint undoes it. With `branch`, the project
 * is linked to that branch afterwards; that is refused while any file here
 * isn't on GitHub.
 */
export const pullFromGithub = inngest.createFunction(
  {
    id: "pull-from-github",
    concurrency: [{ key: "event.data.projectId", limit: 1 }],
    // Takes effect between steps; within the apply step, the Convex side
    // refuses the next batch once the status reads "cancelled".
    cancelOn: [
      {
        event: "github/export.cancel",
        if: "event.data.projectId == async.data.projectId",
      },
    ],
    triggers: [{ event: "github/sync.pull" }],
    onFailure: async ({ event, error, step }) => {
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      if (!internalKey) return;

      const { projectId } = event.data.event.data as PullFromGithubEvent;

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
    const { projectId, userId, sha, branch } = event.data as PullFromGithubEvent;

    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) {
      throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
    }

    const githubToken = await requireJobGithubToken({ internalKey, userId, projectId });

    const project = await step.run("set-pulling-status", async () => {
      await convex.mutation(api.system.updateExportStatus, {
        internalKey,
        projectId,
        status: "exporting",
      });
      return await convex.query(api.system.getProjectById, { internalKey, projectId });
    });
    if (!project?.githubSync) {
      throw userError("Project is not linked to a GitHub repository");
    }
    const [owner, repo] = project.githubSync.repo.split("/");

    // Its own step, so a retried apply never snapshots a half-pulled project.
    const checkpointId = await step.run("create-checkpoint", async () => {
      return await convex
        .mutation(api.githubSync.createPullCheckpoint, {
          internalKey,
          projectId,
          label: branch
            ? `Before pull of ${branch} @ ${sha.slice(0, 7)}`
            : `Before pull from GitHub @ ${sha.slice(0, 7)}`,
        })
        .catch(refusalIsFinal);
    });

    if (branch) {
      await step.run("check-unsent-work", async () => {
        const sync = project.githubSync!;
        const files = await checkpointFiles(internalKey, projectId, checkpointId);
        const block =
          switchBlock(sync) ?? unsentWork(await unsentChanges(new Octokit({ auth: githubToken }), sync, files));
        if (block) throw userError(block);
      });
    }

    // One step: the archive can't be passed between steps. A retry writes the
    // same tree again; unchanged files are left alone.
    await step.run("apply-files", async () => {
      const archive = await readRepoArchive(owner, repo, githubToken, sha, isPrivatePath);
      const { files } = archive;
      const folders = archive.folders.filter(path => !isPrivatePath(path, "folder"));
      const tree = new Map<string, TreeEntry["type"]>([
        ...folders.map((path) => [path, "folder"] as const),
        ...files.map(({ path }) => [path, "file"] as const),
      ]);
      const localFiles = await convex.query(api.system.getProjectFiles, { internalKey, projectId });
      // Convex keeps the second repository's folder whole (ADR 0022).
      const folder = project.folderRepo && folderRepoPath(localFiles, project.folderRepo);
      const localPrivate = Object.entries(buildFilePaths(localFiles))
        .filter(([path, file]) => isPrivatePath(path, file.type) && !(folder && isInside(path, folder)))
        .map(([path, file]) => ({ path, type: file.type }));
      // Keep every excluded local path and its parents; a push never transfers them.
      const preserved: { path: string; type: TreeEntry["type"] }[] = [
        ...planFolderCreation([], localPrivate.map(file => file.path)).map(({ path }) => ({ path, type: "folder" as const })),
        ...localPrivate,
      ];
      for (const { path, type } of preserved) {
        if (tree.has(path) && tree.get(path) !== type) {
          throw userError(`Pull would replace a local private file or its parent: ${path}`);
        }
        tree.set(path, type);
      }
      if (tree.size > MAX_PULL_ENTRIES) {
        throw userError(
          `This pull would exceed ${MAX_PULL_ENTRIES} files and folders, including preserved local private entries. Remove unused files from the project or repository before retrying.`
        );
      }

      const texts = await readTexts(archive);

      if (branch) {
        // Edits made since the checkpoint are in no commit and no checkpoint. A
        // file that already matches the branch was written by an earlier attempt.
        const before = new Map(
          (await checkpointFiles(internalKey, projectId, checkpointId)).map((file) => [file.path, file.content ?? file.storageId])
        );
        const edited = (await currentFiles(internalKey, projectId)).some(
          ({ path, content, storageId }) =>
            before.get(path) !== (content ?? storageId) &&
            (content === undefined ? tree.get(path) !== "file" : texts.get(path) !== content)
        );
        if (edited) {
          throw userError(
            'The project changed while switching, so the switch was stopped. Restore the "Before pull" checkpoint from the history if needed, then try again.'
          );
        }
      }

      // Paths GitHub no longer has go first (the checkpoint keeps them), so
      // the batches never take the project over the file cap.
      await convex
        .mutation(api.githubSync.applyPulledFiles, {
          internalKey,
          projectId,
          checkpointId,
          entries: [],
          tree: [...tree].map(([path, type]) => ({ path, type })),
        })
        .catch(refusalIsFinal);

      for (const batch of chunkFiles(await treeEntries(internalKey, folders, files, texts))) {
        await convex
          .mutation(api.githubSync.applyPulledFiles, { internalKey, projectId, checkpointId, entries: batch })
          .catch(refusalIsFinal);
      }
      await convex
        .mutation(api.githubSync.finishPull, { internalKey, projectId, checkpointId, sha, branch })
        .catch(refusalIsFinal);
    });

    await step.run("set-completed-status", async () => {
      await convex.mutation(api.system.updateExportStatus, {
        internalKey,
        projectId,
        status: "completed",
        repoUrl: `https://github.com/${project.githubSync!.repo}`,
      });
    });

    return { success: true, sha };
  }
);

/**
 * The archive's text files by path; the others are binary. Refuses an archive
 * with a file a project can't hold: left out, it would still be in the pulled
 * commit, and the next push would delete it on GitHub.
 */
export async function readTexts({ files, skipped }: RepoArchive) {
  const unsupported = skipped.filter((path) => !isPrivatePath(path));
  const texts = new Map<string, string>();
  for (const file of files) {
    if (await isBinaryFile(file.content)) continue;
    const content = textFromUtf8Bytes(file.content);
    if (content === null) continue;
    if (Buffer.byteLength(content) > MAX_TEXT_FILE_BYTES) unsupported.push(file.path);
    else texts.set(file.path, content);
  }
  if (unsupported.length > 0) {
    const named = unsupported.slice(0, 5).join(", ");
    const more = unsupported.length > 5 ? ` and ${unsupported.length - 5} more` : "";
    throw userError(
      `These files can't be pulled (symlinks, or text over ${MAX_TEXT_FILE_BYTES / 1024} KB): ${named}${more}`
    );
  }
  return texts;
}

/** What to write, folders first, so each batch's parents already exist. Uploads the binary files. */
export async function treeEntries(
  internalKey: string,
  folders: string[],
  files: RepoArchive["files"],
  texts: Map<string, string>
) {
  const entries: TreeEntry[] = folders
    .sort((a, b) => a.split("/").length - b.split("/").length)
    .map((path) => ({ path, type: "folder" }));
  for (const file of files) {
    const content = texts.get(file.path);
    if (content !== undefined) {
      entries.push({ path: file.path, type: "file", content });
    } else {
      // shortcut: re-uploads unchanged binaries and applyTree drops the
      // copy, and blobs uploaded before a failed or refused batch are
      // never referenced or freed; compare hashes first (and upload only
      // changed files) if asset-heavy repos make either matter.
      const storageId = await uploadBlob(internalKey, file.content);
      entries.push({ path: file.path, type: "file", storageId });
    }
  }
  return entries;
}

/**
 * Our Convex refusals (a run since the checkpoint, a cancel, the file cap)
 * are final: a retry would only write over the run. Their message, which says
 * how to undo a half-applied pull, is shown to the user.
 */
const refusalIsFinal = refusalForUser;

/**
 * Whether the project's files differ from the tree of commit `sha`, the last
 * one synced: any local change, whether a run, a manual edit or a restore.
 */
export async function differsFromCommit(
  octokit: Octokit,
  owner: string,
  repo: string,
  sha: string,
  files: { path: string; content?: string }[]
) {
  const { data: commit } = await octokit.rest.git.getCommit({ owner, repo, commit_sha: sha });
  const { data: tree } = await octokit.rest.git.getTree({
    owner,
    repo,
    tree_sha: commit.tree.sha,
    recursive: "true",
  });
  const remote = new Map(
    tree.tree.flatMap((item) =>
      item.type === "blob" && item.path && item.sha && !isPrivatePath(item.path) ? [[item.path, item.sha] as const] : []
    )
  );
  // shortcut: binaries count by path only; hash them (one download each) if
  // swapping an image must count as a local change.
  return (
    files.length !== remote.size ||
    files.some(
      ({ path, content }) =>
        !remote.has(path) ||
        (content !== undefined && gitBlobSha(Buffer.from(content)) !== remote.get(path))
    )
  );
}
