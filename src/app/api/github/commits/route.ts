import { z } from "zod";
import { NextResponse } from "next/server";

import { listCommits, readCommit } from "@/features/projects/server/git-tools";
import { githubRefusal } from "@/features/projects/server/github-failure";
import { openLinkedProject } from "@/features/projects/server/github-route";
import { GITHUB_COMMITS_RATE_LIMIT } from "@/lib/rate-limit";

const requestSchema = z.object({
  projectId: z.string(),
  page: z.number().int().min(1).max(1000).default(1),
  // Set for one commit and what it changed.
  sha: z.string().regex(/^[0-9a-f]{40}$/).optional(),
});

/** POST /api/github/commits: the linked branch's commits as `CommitList`, or one as `CommitDetails`. */
export async function POST(request: Request) {
  const { found, refused } = await openLinkedProject(request, requestSchema, GITHUB_COMMITS_RATE_LIMIT);
  if (refused) return refused;
  const { data: { page, sha }, octokit, sync } = found;

  try {
    return NextResponse.json(sha ? await readCommit(octokit, sync, sha) : await listCommits(octokit, sync, page));
  } catch (error) {
    return githubRefusal(error, sync);
  }
}
