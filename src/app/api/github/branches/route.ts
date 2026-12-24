import { z } from "zod";
import { NextResponse } from "next/server";

import { GITHUB_SYNC_BRANCH } from "@/features/projects/constants";
import type { BranchList } from "@/features/projects/git-tools";
import { currentFiles, unsentChanges } from "@/features/projects/inngest/push-to-github";
import { createBranch, switchBlock, unsentWork } from "@/features/projects/server/git-tools";
import { listGithubBranches } from "@/features/projects/server/github-branches";
import { refusalResponse } from "@/features/projects/server/github-failure";
import { branchHead, settleStoredSync } from "@/features/projects/server/github-pull-request";
import { openLinkedProject } from "@/features/projects/server/github-route";
import { parseGithubBranch } from "@/features/projects/utils/github-repo";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { GITHUB_BRANCHES_RATE_LIMIT } from "@/lib/rate-limit";

import { api } from "../../../../../convex/_generated/api";

// A switch first compares every file with GitHub.
export const maxDuration = 60;

const requestSchema = z.object({
  projectId: z.string(),
  // Left out to list the branches.
  action: z.enum(["create", "switch"]).optional(),
  name: z.string().max(300).default(""),
});

const refuse = (error: string, status = 409) => NextResponse.json({ error }, { status });

/**
 * POST /api/github/branches: the linked repository's branches, as `BranchList`.
 * With `action`, makes a branch and links the project to it, or switches the
 * project to an existing one through the pull job. A switch is refused while
 * any file here isn't on GitHub.
 */
export async function POST(request: Request) {
  const { found, refused } = await openLinkedProject(request, requestSchema, GITHUB_BRANCHES_RATE_LIMIT);
  if (refused) return refused;
  const { data: { action, name }, internalKey, octokit, project, sync, token, userId } = found;
  const [owner, repo] = sync.repo.split("/");

  if (!action) {
    const listed = await listGithubBranches(owner, repo, token).catch(() => null);
    if (!listed) return refuse(`Couldn't load the branches of ${sync.repo} from GitHub.`, 502);
    const answer: BranchList = {
      current: sync.branch,
      branches: listed.branches.filter((branch) => branch !== GITHUB_SYNC_BRANCH),
      truncated: listed.truncated,
    };
    return NextResponse.json(answer);
  }

  const branch = parseGithubBranch(name);
  if (!branch) return refuse("That isn't a branch name GitHub accepts. Use letters, digits, hyphens and slashes.", 400);
  if (branch === GITHUB_SYNC_BRANCH) {
    return refuse(`${GITHUB_SYNC_BRANCH} is kept for pushes to a branch that changed on GitHub. Choose another one.`, 400);
  }
  if (branch === sync.branch) return refuse(`The project is already on ${branch}.`);
  if (project.exportStatus === "exporting") return refuse("A sync with GitHub is in progress. Try again once it is done.");

  try {
    // A merged or closed pull request changes what counts as already sent.
    const settled = await settleStoredSync(octokit, internalKey, project._id, sync);
    if (action === "create") {
      await createBranch(octokit, internalKey, project._id, settled, branch);
      return NextResponse.json({ success: true });
    }

    if (await convex.query(api.githubSync.isAgentRunning, { internalKey, projectId: project._id })) {
      return refuse("Stop the running agent before switching");
    }
    const sha = await branchHead(octokit, owner, repo, branch);
    if (!sha) return refuse(`${branch} is no longer on GitHub.`, 404);
    // The job checks both again, on the checkpoint it makes.
    const block =
      switchBlock(settled) ??
      unsentWork(await unsentChanges(octokit, settled, await currentFiles(internalKey, project._id)));
    if (block) return refuse(block);
    await inngest.send({ name: "github/sync.pull", data: { projectId: project._id, userId, sha, branch } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return refusalResponse(error, sync);
  }
}
