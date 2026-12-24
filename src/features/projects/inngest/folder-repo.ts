import { NonRetriableError } from "inngest";
import { Octokit } from "octokit";

import { convex } from "@/lib/convex-client";
import { inngest } from "@/inngest/client";
import { readRepoArchive } from "@/features/projects/server/github-archive";
import type { GithubSync } from "@/features/projects/server/github-pull-request";
import { requireJobGithubToken } from "@/features/projects/server/github-token";
import { userError, userMessage } from "@/features/projects/server/user-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { isPrivatePath } from "../../../../convex/projectTransfer";
import { chunkFiles } from "./import-github-repo";
import { readTexts, treeEntries } from "./pull-from-github";
import { pushFolder, refusalForUser } from "./push-to-github";

export const FOLDER_REPO_EVENT = "github/folder.sync";

export interface FolderRepoEvent {
  projectId: Id<"projects">;
  userId: string;
  // Set to import a repository into a new folder; left out to push the folder.
  add?: { folder: string; sync: GithubSync };
  // The user saw the secret check's findings and chose to continue.
  acknowledged?: boolean;
}

/**
 * The project's second repository, in one folder (ADR 0022): imports it, or
 * pushes the folder back to it. Neither writes anything else in the project.
 */
export const syncFolderRepo = inngest.createFunction(
  {
    id: "sync-folder-repo",
    concurrency: [{ key: "event.data.projectId", limit: 1 }],
    // As for a pull: within the import step, Convex refuses the next batch.
    cancelOn: [
      {
        event: "github/export.cancel",
        if: "event.data.projectId == async.data.projectId",
      },
    ],
    triggers: [{ event: FOLDER_REPO_EVENT }],
    onFailure: async ({ event, error, step }) => {
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      if (!internalKey) return;

      const { projectId } = event.data.event.data as FolderRepoEvent;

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
    const { projectId, userId, add, acknowledged } = event.data as FolderRepoEvent;

    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) {
      throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
    }

    const githubToken = await requireJobGithubToken({ internalKey, userId, projectId });

    await step.run("set-syncing-status", async () => {
      await convex.mutation(api.system.updateExportStatus, { internalKey, projectId, status: "exporting" });
    });

    if (add) {
      // Its own step, so a retried import never snapshots a half-written folder.
      const checkpointId = await step.run("create-checkpoint", async () => {
        return await convex
          .mutation(api.githubSync.createPullCheckpoint, {
            internalKey,
            projectId,
            label: `Before adding ${add.sync.repo}`,
          })
          .catch(refusalForUser);
      });
      // One step: the archive can't be passed between steps. A retry writes the same files again.
      await step.run("import-files", () => importFiles({ internalKey, projectId, checkpointId }, githubToken, add));
    } else {
      await step.run("push-files", () =>
        pushFolder(new Octokit({ auth: githubToken }), internalKey, projectId, acknowledged)
      );
    }

    await step.run("set-finished-status", async () => {
      const project = await convex.query(api.system.getProjectById, { internalKey, projectId });
      // "completed" is about the project's own repository, which may not exist yet.
      const own = project?.githubSync?.repo;
      await convex.mutation(api.system.updateExportStatus, {
        internalKey,
        projectId,
        ...(own ? { status: "completed" as const, repoUrl: `https://github.com/${own}` } : {}),
      });
    });
  }
);

/** Writes every file of the repository into the new folder, or refuses it whole. */
async function importFiles(
  job: { internalKey: string; projectId: Id<"projects">; checkpointId: Id<"checkpoints"> },
  githubToken: string,
  { folder, sync }: NonNullable<FolderRepoEvent["add"]>
) {
  const [owner, repo] = sync.repo.split("/");
  const archive = await readRepoArchive(owner, repo, githubToken, sync.lastSyncedSha, isPrivatePath);
  if (archive.files.length === 0) {
    throw userError(`${sync.repo} has no files to import on ${sync.branch}.`);
  }
  const folders = archive.folders.filter((path) => !isPrivatePath(path, "folder"));
  const texts = await readTexts(archive);

  await convex
    .mutation(api.folderRepo.link, { ...job, name: folder, sync, count: folders.length + archive.files.length })
    .catch(refusalForUser);
  for (const entries of chunkFiles(await treeEntries(job.internalKey, folders, archive.files, texts))) {
    await convex.mutation(api.folderRepo.writeFiles, { ...job, entries }).catch(refusalForUser);
  }
  await convex.mutation(api.folderRepo.finish, job).catch(refusalForUser);
}
