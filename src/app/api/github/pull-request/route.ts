import { z } from "zod";
import { NextResponse } from "next/server";

import { githubRefusal } from "@/features/projects/server/github-failure";
import { settleStoredSync } from "@/features/projects/server/github-pull-request";
import { readPullRequest } from "@/features/projects/server/github-review";
import { openLinkedProject } from "@/features/projects/server/github-route";
import { GITHUB_PULL_REQUEST_RATE_LIMIT } from "@/lib/rate-limit";

const requestSchema = z.object({
  projectId: z.string(),
  // Left out for the one the project sent, or the one last changed.
  number: z.number().int().positive().optional(),
});

/** POST /api/github/pull-request: a pull request of the linked repository, as `PullRequestView`. */
export async function POST(request: Request) {
  const { found, refused } = await openLinkedProject(request, requestSchema, GITHUB_PULL_REQUEST_RATE_LIMIT);
  if (refused) return refused;
  const { data, internalKey, octokit, project, sync } = found;

  try {
    const view = await readPullRequest(octokit, sync, data.number);
    // Merged or closed on GitHub meanwhile: the project can sync with the branch again.
    if (view.pull && view.pull.number === sync.pullRequest?.number && view.pull.state !== "open") {
      await settleStoredSync(octokit, internalKey, project._id, sync);
    }
    return NextResponse.json(view);
  } catch (error) {
    return githubRefusal(error, sync);
  }
}
