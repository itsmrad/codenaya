import ky from "ky";
import { isBinaryFile } from "isbinaryfile";
import { NonRetriableError } from "inngest";

import { convex } from "@/lib/convex-client";
import { inngest } from "@/inngest/client";
import { getJobGithubToken } from "@/features/projects/server/github-token";
import { readRepoArchive } from "@/features/projects/server/github-archive";
import { planFolderCreation, splitPath } from "@/features/projects/utils/github-tree";
import { inspectImportedProject, isRealEnvFile } from "@/features/projects/utils/inspect-imported-project";
import { MAX_SKIPPED_FILES_LISTED } from "@/features/projects/constants";
import { planSeedTree, type SeedFile } from "@/features/templates/seed-files";

import { api } from "../../../../convex/_generated/api";
import { Id } from "../../../../convex/_generated/dataModel";

// ponytail: fixed caps, well inside Convex's 16 MiB args/writes and 4,096
// queries per mutation (createFiles runs one sibling lookup per file).
export const MAX_BATCH_FILES = 100;
const MAX_BATCH_BYTES = 4 * 1024 * 1024;
// A Convex document is capped at 1 MiB; a bigger file would fail its batch.
export const MAX_TEXT_FILE_BYTES = 900 * 1024;

interface ImportGithubRepoEvent {
  owner: string;
  repo: string;
  projectId: Id<"projects">;
  userId: string;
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
          error: error.name === "NonRetriableError" ? error.message : undefined,
        });
      });
    },
  },
  async ({ event, step }) => {
    const { owner, repo, projectId, userId } =
      event.data as ImportGithubRepoEvent;

    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) {
      throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
    };

    // No linked account: the route checked the repo is public, so read it
    // unauthenticated (#364).
    const githubToken = await getJobGithubToken({ internalKey, userId, projectId });

    // One step: the archive can't be passed between steps (step output is
    // persisted), and a retry starts again from a clean project.
    const importInfo = await step.run("import-files", async () => {
      // Cleanup deletes one bounded batch per call (#212).
      let cleaned = false;
      while (!cleaned) {
        ({ done: cleaned } = await convex.mutation(api.system.cleanup, {
          internalKey,
          projectId
        }));
      }

      const { folders, files } = await readRepoArchive(owner, repo, githubToken, undefined, isRealEnvFile);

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
      const tooLarge: string[] = [];

      // A file that can't be stored fails the step, so the retry starts clean.
      for (const file of files) {
        const buffer = file.content;
        const { name, parentPath } = splitPath(file.path);
        const parentId = parentPath ? folderIdMap[parentPath] : undefined;

        if (await isBinaryFile(buffer)) {
          const storageId = await uploadBlob(internalKey, buffer);

          await convex.mutation(api.system.createBinaryFile, {
            internalKey,
            projectId,
            name,
            storageId,
            parentId,
          });
        } else {
          const content = buffer.toString("utf-8");
          if (Buffer.byteLength(content) > MAX_TEXT_FILE_BYTES) {
            tooLarge.push(file.path);
          } else {
            textFiles.push({ path: file.path, content });
          }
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
        ...(tooLarge.length > 0 && {
          skippedFiles: tooLarge.slice(0, MAX_SKIPPED_FILES_LISTED),
          skippedCount: tooLarge.length,
        }),
      };
    });

    await step.run("set-completed-status", async () => {
      await convex.mutation(api.system.updateImportStatus, {
        internalKey,
        projectId,
        status: "completed",
        importInfo,
      });
    });

    return { success: true, projectId };
  }
);

/** Stores a binary file's bytes in Convex storage. */
export async function uploadBlob(internalKey: string, body: Buffer<ArrayBuffer>) {
  const uploadUrl = await convex.mutation(api.system.generateUploadUrl, { internalKey });
  const { storageId } = await ky
    .post(uploadUrl, {
      headers: { "Content-Type": "application/octet-stream" },
      body,
    })
    .json<{ storageId: Id<"_storage"> }>();
  return storageId;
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
