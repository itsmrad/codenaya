import { z } from "zod";
import { NextResponse } from "next/server";

import { FOLDER_REPO_EVENT, type FolderRepoEvent } from "@/features/projects/inngest/folder-repo";
import { refusalResponse } from "@/features/projects/server/github-failure";
import { branchHead, readWritableRepo } from "@/features/projects/server/github-pull-request";
import { openProject } from "@/features/projects/server/github-route";
import { parseGithubBranch, parseGithubRepo } from "@/features/projects/utils/github-repo";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { GITHUB_FOLDER_RATE_LIMIT } from "@/lib/rate-limit";

import { api } from "../../../../../convex/_generated/api";
import { isPrivatePath } from "../../../../../convex/projectTransfer";

const requestSchema = z.object({
  projectId: z.string(),
  // Set to add a second repository; left out to push the one there is.
  add: z
    .object({ repo: z.string().max(500), folder: z.string().trim().max(64), branch: z.string().max(300).default("") })
    .optional(),
  // Set once the user chose to continue past the secret check's findings.
  acknowledged: z.boolean().optional(),
});

// One plain folder name, so it is the same everywhere the project goes.
const FOLDER_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

const refuse = (error: string, status = 409) => NextResponse.json({ error }, { status });

/**
 * POST /api/github/folder: imports a second repository into a new folder of the
 * project, or pushes that folder back to it (ADR 0022).
 */
export async function POST(request: Request) {
  const { found, refused } = await openProject(request, requestSchema, GITHUB_FOLDER_RATE_LIMIT);
  if (refused) return refused;
  const { data: { add, acknowledged }, internalKey, octokit, project, userId } = found;
  const projectId = project._id;

  if (project.exportStatus === "exporting") return refuse("A sync with GitHub is in progress. Try again once it is done.");
  if (await convex.query(api.githubSync.isAgentRunning, { internalKey, projectId })) {
    return refuse("Stop the running agent first");
  }
  const start = async (data: Omit<FolderRepoEvent, "projectId" | "userId">) => {
    await inngest.send({ name: FOLDER_REPO_EVENT, data: { projectId, userId, ...data } });
    return NextResponse.json({ success: true });
  };

  if (!add) {
    if (!project.folderRepo) return refuse("This project has no second repository to push to.", 400);
    if (!project.folderRepo.ready) return refuse("The import didn't finish. Remove the second repository, then add it again.");
    return start({ acknowledged });
  }

  if (project.folderRepo) return refuse("This project already has a second repository. Remove it first.");
  const { folder } = add;
  if (!FOLDER_NAME.test(folder) || isPrivatePath(folder, "folder")) {
    return refuse("Choose another folder name. Use letters, digits, hyphens and dots, and no name kept for build output.", 400);
  }
  const slug = parseGithubRepo(add.repo);
  if (!slug) return refuse("That isn't a GitHub repository. Use its address, or owner/name.", 400);
  const chosen = add.branch.trim();
  const named = chosen ? parseGithubBranch(chosen) : undefined;
  if (named === null) return refuse("That isn't a branch name GitHub accepts.", 400);

  try {
    // The name GitHub has for it now, in case it was renamed.
    const { full_name: repo, default_branch } = await readWritableRepo(octokit, slug);
    if (project.githubSync?.repo.toLowerCase() === repo.toLowerCase()) {
      return refuse(`${repo} is this project's own repository. Choose another one.`);
    }
    const branch = named ?? default_branch;
    const [owner, name] = repo.split("/");
    const sha = await branchHead(octokit, owner, name, branch);
    if (!sha) return refuse(`${repo} has no branch named ${branch}.`, 404);
    return await start({ add: { folder, sync: { repo, branch, lastSyncedSha: sha, lastSyncedAt: Date.now() } } });
  } catch (error) {
    return refusalResponse(error, { repo: slug, branch: named ?? "default branch" });
  }
}
