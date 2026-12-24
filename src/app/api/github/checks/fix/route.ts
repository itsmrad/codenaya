import { z } from "zod";
import { NextResponse } from "next/server";

import { failedChecksPrompt } from "@/features/projects/server/github-checks";
import { githubRefusal } from "@/features/projects/server/github-failure";
import { openLinkedProject } from "@/features/projects/server/github-route";
import { lastPushedSha } from "@/features/projects/utils/github-checks";
import { GITHUB_FIX_CHECKS_RATE_LIMIT } from "@/lib/rate-limit";

export const maxDuration = 60;

const requestSchema = z.object({ projectId: z.string() });

/**
 * POST /api/github/checks/fix: the chat request that fixes the failed checks of
 * the last commit sent, as `{ prompt }`. It starts nothing: the browser sends it
 * like any message, with the model, checks and price of one.
 */
export async function POST(request: Request) {
  const { found, refused } = await openLinkedProject(request, requestSchema, GITHUB_FIX_CHECKS_RATE_LIMIT);
  if (refused) return refused;
  const { internalKey, octokit, project, sync } = found;

  try {
    const prompt = await failedChecksPrompt(octokit, {
      internalKey,
      projectId: project._id,
      repo: sync.repo,
      sha: lastPushedSha(sync),
    });
    return prompt
      ? NextResponse.json({ prompt })
      : NextResponse.json({ error: "No check failed in a way the agent could fix. Look at it on GitHub." }, { status: 409 });
  } catch (error) {
    return githubRefusal(error, sync);
  }
}
