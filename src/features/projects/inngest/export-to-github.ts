import ky from "ky";
import { Octokit, RequestError } from "octokit";
import { NonRetriableError } from "inngest";

import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";
import { inngest } from "@/inngest/client";
import { requireJobGithubToken } from "@/features/projects/server/github-token";
import { buildFilePaths } from "@/features/projects/utils/github-tree";
import { getInstructionsExportFile } from "@/features/projects/instructions";

import { api } from "../../../../convex/_generated/api";
import { Doc, Id } from "../../../../convex/_generated/dataModel";

interface ExportToGithubEvent {
  projectId: Id<"projects">;
  repoName: string;
  visibility: "public" | "private";
  description?: string;
  userId: string;
};

type FileWithUrl = Doc<"files"> & {
  storageUrl: string | null;
};

type TreeEntry = {
  path: string;
  mode: "100644";
  type: "blob";
  content?: string;
  sha?: string;
};

// GitHub ends a request that takes over 10 s, so a large project goes up as
// several trees, each built on the one before.
const MAX_TREE_ENTRIES = 500;
const MAX_TREE_BYTES = 4_000_000;

function treeBatches(entries: TreeEntry[]) {
  const batches: TreeEntry[][] = [];
  let bytes = 0;
  for (const entry of entries) {
    const size = Buffer.byteLength(JSON.stringify(entry));
    const batch = batches.at(-1);
    if (!batch || batch.length === MAX_TREE_ENTRIES || bytes + size > MAX_TREE_BYTES) {
      batches.push([entry]);
      bytes = size;
    } else {
      batch.push(entry);
      bytes += size;
    }
  }
  return batches;
}

function isNameTaken(error: unknown) {
  if (!(error instanceof RequestError) || error.status !== 422) return false;
  const body = error.response?.data as { errors?: { field?: string; message?: string }[] } | undefined;
  return !!body?.errors?.some(
    ({ field, message }) => field === "name" && message?.includes("already exists")
  );
}

export const exportToGithub = inngest.createFunction(
  {
    id: "export-to-github",
    cancelOn: [
      {
        event: "github/export.cancel",
        if: "event.data.projectId == async.data.projectId"
      },
    ],
    triggers: [{ event: "github/export.repo" }],
    onFailure: async ({ event, error, step }) => {
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      if (!internalKey) return;

      const { projectId } = event.data.event.data as ExportToGithubEvent;

      await step.run("set-failed-status", async () => {
        await convex.mutation(api.system.updateExportStatus, {
          internalKey,
          projectId,
          status: "failed",
          error: error.name === "NonRetriableError" ? error.message : undefined,
        });
      });
    }
  },
  async ({ event, step }) => {
    const {
      projectId,
      repoName,
      visibility,
      description,
      userId,
    } = event.data as ExportToGithubEvent;

    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) {
      throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");
    };

    const githubToken = await requireJobGithubToken({ internalKey, userId, projectId });

    // Set status to exporting
    await step.run("set-exporting-status", async () => {
      await convex.mutation(api.system.updateExportStatus, {
        internalKey,
        projectId,
        status: "exporting",
      });
    });

    const octokit = new Octokit({ auth: githubToken });

    // Get authenticated user
    const { data: user } = await step.run("get-github-user", async () => {
      return await octokit.rest.users.getAuthenticated();
    });

    // Create the new repository with auto_init to have an initial commit
    const { data: repo } = await step.run("create-repo", async () => {
      // A lost response also reads as taken on retry: nothing on the repo
      // proves this run made it, so it is not reused.
      return await octokit.rest.repos.createForAuthenticatedUser({
        name: repoName,
        description: description || `Exported from Codenaya`,
        private: visibility === "private",
        auto_init: true,
      }).catch(error => {
        if (isNameTaken(error)) {
          throw new NonRetriableError(`You already have a repository named ${repoName}. Pick another name.`);
        }
        throw error;
      });
    });

    // Wait for GitHub to initialize the repo (auto_init is async on GitHub's side)
    await step.sleep("wait-for-repo-init", "3s");

    // Get the initial commit SHA (we need this as parent for our commit)
    const initialCommitSha = await step.run("get-initial-commit", async () => {
      const { data: ref } = await octokit.rest.git.getRef({
        owner: user.login,
        repo: repoName,
        ref: "heads/main",
      });
      return ref.object.sha;
    });

    // One step: a step's output is persisted and capped at 4 MiB, so file text
    // never leaves it. A retry makes new objects; the old ones are unreferenced.
    const commit = await step.run("commit-files", async () => {
      // Fetch all project files with storage URLs
      const files = (await convex.query(api.files.getTransferFiles, {
        internalKey,
        projectId,
      }).catch(error => {
        const refusal = getAppError(error);
        if (refusal?.code === "LIMIT_EXCEEDED") throw new NonRetriableError(refusal.message);
        throw error;
      })) as FileWithUrl[];

      const filePaths = buildFilePaths(files);

      // Filter to only actual files (not folders)
      const fileEntries = Object.entries(filePaths).filter(
        ([, file]) => file.type === "file"
      );

      if (fileEntries.length === 0) {
        throw new NonRetriableError("No files to export");
      }

      // The project instructions ship as AGENTS.md when set (#299)
      const project = await convex.query(api.system.getProjectById, { internalKey, projectId });
      const instructionsFile = getInstructionsExportFile(project?.instructions, Object.keys(filePaths));

      // Text goes inline in the tree: GitHub takes one write per second, so
      // only binaries get a blob request of their own.
      // shortcut: a few hundred binaries still outlast one request; upload them
      // in batched steps if that happens.
      const entries: TreeEntry[] = [];
      for (const [path, file] of fileEntries) {
        if (file.content !== undefined) {
          entries.push({ path, mode: "100644", type: "blob", content: file.content });
        } else if (file.storageUrl) {
          // Binary file - fetch and base64 encode
          const response = await ky.get(file.storageUrl);
          const buffer = Buffer.from(await response.arrayBuffer());
          const { data: blob } = await octokit.rest.git.createBlob({
            owner: user.login,
            repo: repoName,
            content: buffer.toString("base64"),
            encoding: "base64",
          });
          entries.push({ path, mode: "100644", type: "blob", sha: blob.sha });
        }
        // Files with no content are skipped
      }

      if (instructionsFile) {
        entries.push({ ...instructionsFile, mode: "100644", type: "blob" });
      }

      if (entries.length === 0) {
        throw new NonRetriableError("Failed to create any file blobs");
      }

      let treeSha: string | undefined;
      for (const batch of treeBatches(entries)) {
        const { data: tree } = await octokit.rest.git.createTree({
          owner: user.login,
          repo: repoName,
          base_tree: treeSha,
          tree: batch,
        });
        treeSha = tree.sha;
      }

      // Create the commit with the initial commit as parent
      const { data: created } = await octokit.rest.git.createCommit({
        owner: user.login,
        repo: repoName,
        message: "Initial commit from Codenaya",
        tree: treeSha!,
        parents: [initialCommitSha],
      });

      return {
        sha: created.sha,
        filesExported: entries.length,
        // On Convex's clock, like the runs it is compared with. Runs after
        // the newest file write are left for the next push.
        lastSyncedAt: Math.max(0, ...files.map((file) => file.updatedAt)),
      };
    });

    // Fast-forward main to our commit, which builds on the auto_init one
    await step.run("update-branch-ref", async () => {
      return await octokit.rest.git.updateRef({
        owner: user.login,
        repo: repoName,
        ref: "heads/main",
        sha: commit.sha,
      });
    });

    // Set status to completed with repo URL, and link the repo so later
    // changes are pushed to it (#343)
    await step.run("set-completed-status", async () => {
      await convex.mutation(api.system.setGithubSync, {
        internalKey,
        projectId,
        githubSync: {
          repo: repo.full_name,
          branch: "main",
          lastSyncedSha: commit.sha,
          lastSyncedAt: commit.lastSyncedAt,
        },
      });
      await convex.mutation(api.system.updateExportStatus, {
        internalKey,
        projectId,
        status: "completed",
        repoUrl: repo.html_url,
      });
    });

    return {
      success: true,
      repoUrl: repo.html_url,
      filesExported: commit.filesExported,
    };
  }
);
