import { z } from "zod";
import { NextResponse } from "next/server";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { parseJsonBody } from "@/lib/parse-json-body";

import { inngest } from "@/inngest/client";
import {
  getGithubToken,
  githubNotLinkedResponse,
} from "@/features/projects/server/github-token";
import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import { PR_BODY_MAX, PR_TITLE_MAX } from "@/features/projects/pull-request";
import {
  GITHUB_PUSH_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";

const requestSchema = z.object({
  projectId: z.string(),
  // Set to open or update a pull request instead of pushing to the branch.
  pullRequest: z
    .object({
      title: z.string().trim().min(1).max(PR_TITLE_MAX).optional(),
      body: z.string().max(PR_BODY_MAX).optional(),
    })
    .optional(),
  // Set once the user chose to continue past the secret check's findings.
  acknowledged: z.boolean().optional(),
});

/**
 * POST /api/github/push: pushes the project's changes to its linked repo (#343),
 * or with `pullRequest` to a pull request against it (ADR 0018).
 */
export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();

  if (unauthorized) {
    return unauthorized;
  }

  const rateLimit = checkRateLimit(userId, GITHUB_PUSH_RATE_LIMIT);

  if (!rateLimit.allowed) {
    return rateLimitedResponse(rateLimit);
  }

  const { data, invalid } = await parseJsonBody(request, requestSchema);

  if (invalid) {
    return invalid;
  }

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;

  if (!internalKey) {
    return NextResponse.json(
      { error: "Server configuration error" },
      { status: 500 }
    );
  }

  const { found: project, notFound } = await requireOwnedProject({
    internalKey,
    userId,
    projectId: data.projectId,
  });

  if (notFound) {
    return notFound;
  }

  if (!project.githubSync) {
    return NextResponse.json(
      { error: "Export this project to GitHub first" },
      { status: 400 }
    );
  }

  // Checked here for a clear error; the job looks the token up itself (#211).
  if (!(await getGithubToken(userId))) {
    return githubNotLinkedResponse();
  }

  const event = await inngest.send({
    name: "github/sync.push",
    data: {
      projectId: project._id,
      userId,
      pullRequest: data.pullRequest,
      acknowledged: data.acknowledged,
    },
  });

  return NextResponse.json({ success: true, eventId: event.ids[0] });
}
