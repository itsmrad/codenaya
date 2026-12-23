import { z } from "zod";
import { Octokit, RequestError } from "octokit";
import { NextResponse } from "next/server";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { draftPullRequest } from "@/features/projects/inngest/push-to-github";
import {
  getGithubToken,
  githubNotLinkedResponse,
} from "@/features/projects/server/github-token";
import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import { userMessage } from "@/features/projects/server/user-error";
import { parseJsonBody } from "@/lib/parse-json-body";
import {
  GITHUB_PR_DRAFT_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";

const requestSchema = z.object({ projectId: z.string() });

/**
 * POST /api/github/push/draft: the title and description a new pull request
 * starts with, or `{ open }` when one is already open (ADR 0018).
 */
export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const rateLimit = checkRateLimit(userId, GITHUB_PR_DRAFT_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }

  const { found: project, notFound } = await requireOwnedProject({
    internalKey,
    userId,
    projectId: data.projectId,
  });
  if (notFound) return notFound;

  if (!project.githubSync) {
    return NextResponse.json({ error: "Export this project to GitHub first" }, { status: 400 });
  }

  const token = await getGithubToken(userId);
  if (!token) return githubNotLinkedResponse();

  try {
    return NextResponse.json(
      await draftPullRequest(new Octokit({ auth: token }), internalKey, project._id)
    );
  } catch (error) {
    // Ours are written for the user; anything else is a real failure.
    const message = error instanceof Error ? userMessage(error) : undefined;
    if (message) {
      return NextResponse.json({ error: message }, { status: 409 });
    }
    // Rate limits and outages, which `explainGithubError` leaves as they are.
    if (error instanceof RequestError) {
      return NextResponse.json(
        { error: "GitHub couldn't be reached. Try again in a few minutes." },
        { status: 502 }
      );
    }
    throw error;
  }
}
