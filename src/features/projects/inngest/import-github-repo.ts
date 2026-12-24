import ky from "ky";
import { isBinaryFile } from "isbinaryfile";
import { NonRetriableError } from "inngest";

import { convex } from "@/lib/convex-client";
import { inngest } from "@/inngest/client";
import { startNextQueued } from "@/features/conversations/server/start-queued";
import { getJobGithubToken } from "@/features/projects/server/github-token";
import { githubBranchExists } from "@/features/projects/server/github-branches";
import { readRepoArchive } from "@/features/projects/server/github-archive";
import { userError, userMessage } from "@/features/projects/server/user-error";
import { parseGithubBranch } from "@/features/projects/utils/github-repo";
import { planFolderCreation, splitPath } from "@/features/projects/utils/github-tree";
import { inspectImportedProject, isRealEnvFile } from "@/features/projects/utils/inspect-imported-project";
import {
  IMPORT_DISPATCH_FAILED,
  MAX_SKIPPED_FILE_PATH_LENGTH,
  MAX_SKIPPED_FILES_LISTED,
} from "@/features/projects/constants";
import { planSeedTree, type SeedFile } from "@/features/templates/seed-files";
import { textFromUtf8Bytes } from "@/features/projects/utf8-text";

import { api } from "../../../../convex/_generated/api";
import { Id } from "../../../../convex/_generated/dataModel";

// ponytail: fixed caps, well inside Convex's 16 MiB args/writes and 4,096
// queries per mutation (createFiles runs one sibling lookup per file).
export const MAX_BATCH_FILES = 100;
const MAX_BATCH_BYTES = 4 * 1024 * 1024;
// A Convex document is capped at 1 MiB; a bigger file would fail its batch.
export const MAX_TEXT_FILE_BYTES = 900 * 1024;
// ky defaults to 10 s, which a large binary on a slow link can miss. Each
// attempt waits at most 60 s. Failed attempts share a 150 s budget so two
// stuck files cannot outlast the 300 s function limit.
export const UPLOAD_TIMEOUT_MS = 60_000;
export const UPLOAD_FAILURE_BUDGET_MS = 150_000;
const UPLOAD_ATTEMPTS = 2;
const UPLOAD_BUDGET_EXHAUSTED =
  "The files could not be stored in time. Please try the import again.";

interface ImportGithubRepoEvent {
  owner: string;
  repo: string;
  projectId: Id<"projects">;
  userId: string;
  /** Missing from events sent by app versions that did not include it. */
  dispatchCheckId?: Id<"_scheduled_functions">;
  /** Missing: GitHub's default branch, as older app versions imported. */
  branch?: string;
}

export const importGithubRepo = inngest.createFunction(
  {
    id: "import-github-repo",
    // One import per user at a time; more wait in the queue (#242).
    concurrency: [{ key: "event.data.userId", limit: 1 }],
    triggers: [{ event: "github/import.repo" }],
    onFailure: async ({ event, error, step }) => {
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      if (!internalKey) return;

      const { projectId } = event.data.event.data as ImportGithubRepoEvent;

      await step.run("set-failed-status", async () => {
        await convex.mutation(api.system.updateImportStatus, {
          internalKey,
          projectId,
          status: "failed",
          // Ours are written for the user; anything else stays in the logs.
          error: userMessage(error),
        });
      });
    },
  },
  async ({ event, step }) => {
    const { owner, repo, projectId, userId, dispatchCheckId, branch: rawBranch } =
      event.data as ImportGithubRepoEvent;

    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) {
      throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
    };

    // No linked account: the route checked the repo is public, so read it
    // unauthenticated (#364).
    const githubToken = await getJobGithubToken({ internalKey, userId, projectId });

    let branch: string | undefined;
    if (rawBranch !== undefined) {
      const parsed = parseGithubBranch(rawBranch);
      if (!parsed) throw userError("Invalid branch name");
      branch = parsed;
    }

    const dispatchMarkedFailed = async () => {
      const project = await convex.query(api.system.getOwnedProject, {
        internalKey,
        projectId,
        userId,
      });
      return (
        project?.importStatus === "failed" &&
        project.importError === IMPORT_DISPATCH_FAILED
      );
    };

    // One step: the archive can't be passed between steps (step output is
    // persisted), and a retry starts again from a clean project.
    const importInfo = await step.run("import-files", async () => {
      // The job owns the end state from here, so end the stuck-import check: the
      // route may not have. Before the first read below, or the check could still
      // fire after it. A failed cancel must not fail the import.
      if (dispatchCheckId) {
        try {
          await convex.mutation(api.projects.confirmImportDispatch, { internalKey, dispatchCheckId });
        } catch (error) {
          console.error("[github-import] Failed to cancel the dispatch check", error);
        }
      }

      // A lost Inngest reply can mark this project failed while the job still
      // runs. Stop before cleanup so a started import is left alone.
      if (await dispatchMarkedFailed()) return null;

      // Cleanup deletes one bounded batch per call (#212).
      let cleaned = false;
      while (!cleaned) {
        ({ done: cleaned } = await convex.mutation(api.system.cleanup, {
          internalKey,
          projectId
        }));
      }

      if (branch && !(await githubBranchExists(owner, repo, githubToken, branch))) {
        throw userError(
          `That branch is gone from ${owner}/${repo}. Pick another branch and import again.`,
        );
      }

      const { folders, files } = await readRepoArchive(owner, repo, githubToken, branch, isRealEnvFile);

      // Recheck after the download: the route may have marked dispatch failed
      // while the archive was in flight. shortcut: a mark between this check
      // and the first write can still race.
      if (await dispatchMarkedFailed()) return null;

      const project = await convex.query(api.system.getProjectById, { internalKey, projectId });
      if (!project || project.deletingAt !== undefined) return null;

      const folderIdMap: Record<string, Id<"files">> = {};

      for (const { path, name, parentPath } of planFolderCreation(folders, files.map((file) => file.path))) {
        const parentId = parentPath ? folderIdMap[parentPath] : undefined;

        folderIdMap[path] = await convex.mutation(api.system.createFolder, {
          internalKey,
          projectId,
          name,
          parentId,
        });
      }

      const textFiles: SeedFile[] = [];
      const skipped: string[] = [];
      const uploadBudget = { remainingMs: UPLOAD_FAILURE_BUDGET_MS };

      // A text batch that fails still retries from a clean project. A binary
      // upload is retried on its own, then skipped so one file cannot wipe
      // the rest of the import. Once the failure budget is gone the import
      // stops, rather than skipping every remaining file and completing.
      for (const file of files) {
        const buffer = file.content;
        const { name, parentPath } = splitPath(file.path);
        const parentId = parentPath ? folderIdMap[parentPath] : undefined;

        const text = (await isBinaryFile(buffer)) ? null : textFromUtf8Bytes(buffer);
        if (text === null) {
          let storageId: Id<"_storage">;
          try {
            storageId = await uploadBlobWithRetry(internalKey, buffer, uploadBudget);
          } catch (error) {
            if (userMessage(error as Error)) throw error;
            console.error("[github-import] Skipped a binary that could not be stored", file.path, error);
            skipped.push(file.path);
            continue;
          }
          try {
            await convex.mutation(api.system.createBinaryFile, {
              internalKey,
              projectId,
              name,
              storageId,
              parentId,
            });
          } catch (error) {
            await convex.mutation(api.system.releaseUpload, { internalKey, storageId }).catch(() => {});
            throw error;
          }
        } else if (Buffer.byteLength(text) > MAX_TEXT_FILE_BYTES) {
          skipped.push(file.path);
        } else {
          textFiles.push({ path: file.path, content: text });
        }
      }

      // One write per batch, not per file: each write re-runs every file-list
      // subscriber (#411). A failed batch throws, and the retry starts clean.
      for (const [folder, folderFiles] of planSeedTree(textFiles).filesByFolder) {
        for (const batch of chunkFiles(folderFiles)) {
          await convex.mutation(api.system.createFiles, {
            internalKey,
            projectId,
            parentId: folder ? folderIdMap[folder] : undefined,
            files: batch,
          });
        }
      }
      return {
        ...inspectImportedProject([
          ...textFiles,
          ...folders.map((path) => ({ path, content: "" })),
        ]),
        ...(skipped.length > 0 && {
          skippedFiles: skipped.slice(0, MAX_SKIPPED_FILES_LISTED).map((path) => path.slice(0, MAX_SKIPPED_FILE_PATH_LENGTH)),
          skippedCount: skipped.length,
        }),
      };
    });

    if (!importInfo) {
      return { success: false, projectId };
    }

    const statusWrite = await step.run("set-completed-status", () =>
      convex.mutation(api.system.updateImportStatus, {
        internalKey,
        projectId,
        status: "completed",
        importInfo,
      })
    );

    if (statusWrite !== "refused") {
      // What was sent during the import (ADR 0020). The files are in, so a queue that
      // can't start must not fail the import: `pauseUnstarted` pauses it.
      await startNextQueued({ internalKey, projectId, step }).catch((error) =>
        console.error("[github-import] Failed to pause the waiting messages", { projectId }, error));
    }

    return { success: statusWrite !== "refused", projectId };
  }
);

/** Stores a binary file's bytes in Convex storage. */
export async function uploadBlob(
  internalKey: string,
  body: Buffer<ArrayBuffer>,
  timeout = UPLOAD_TIMEOUT_MS,
) {
  const uploadUrl = await convex.mutation(api.system.generateUploadUrl, { internalKey });
  const { storageId } = await ky
    .post(uploadUrl, {
      headers: { "Content-Type": "application/octet-stream" },
      body,
      timeout,
    })
    .json<{ storageId: Id<"_storage"> }>();
  return storageId;
}

async function uploadBlobWithRetry(
  internalKey: string,
  body: Buffer<ArrayBuffer>,
  budget: { remainingMs: number },
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < UPLOAD_ATTEMPTS; attempt++) {
    if (budget.remainingMs <= 0) throw userError(UPLOAD_BUDGET_EXHAUSTED);
    const timeout = Math.min(UPLOAD_TIMEOUT_MS, budget.remainingMs);
    const started = Date.now();
    try {
      return await uploadBlob(internalKey, body, timeout);
    } catch (error) {
      lastError = error;
      budget.remainingMs = Math.max(0, budget.remainingMs - (Date.now() - started));
    }
  }
  if (budget.remainingMs <= 0) throw userError(UPLOAD_BUDGET_EXHAUSTED);
  throw lastError;
}

/** Cuts a folder's files into batches within MAX_BATCH_FILES and MAX_BATCH_BYTES. */
export function chunkFiles<T extends { content?: string }>(files: T[]) {
  const batches: T[][] = [];
  let bytes = 0;
  for (const file of files) {
    const size = Buffer.byteLength(file.content ?? "");
    const batch = batches.at(-1);
    if (batch && batch.length < MAX_BATCH_FILES && bytes + size <= MAX_BATCH_BYTES) {
      batch.push(file);
      bytes += size;
    } else {
      batches.push([file]);
      bytes = size;
    }
  }
  return batches;
}
