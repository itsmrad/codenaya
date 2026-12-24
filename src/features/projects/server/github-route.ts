import { NextResponse } from "next/server";
import { Octokit } from "octokit";
import type { z } from "zod";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { parseJsonBody } from "@/lib/parse-json-body";
import { type RateLimitConfig, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { getGithubToken, githubNotLinkedResponse } from "./github-token";
import { requireOwnedProject } from "./require-owned-project";

/**
 * What every route about a project's linked repository does first: sign-in,
 * rate limit, input, ownership, link and GitHub account, in that order.
 *
 *   const { found, refused } = await openLinkedProject(request, schema, LIMIT);
 *   if (refused) return refused;
 */
export async function openLinkedProject<S extends z.ZodType<{ projectId: string }>>(
  request: Request,
  schema: S,
  limit: RateLimitConfig
) {
  const refuse = (refused: Response) => ({ found: undefined, refused });

  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return refuse(unauthorized);

  const rateLimit = checkRateLimit(userId, limit);
  if (!rateLimit.allowed) return refuse(rateLimitedResponse(rateLimit));

  const { data, invalid } = await parseJsonBody(request, schema);
  if (invalid) return refuse(invalid);

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    return refuse(NextResponse.json({ error: "Server configuration error" }, { status: 500 }));
  }

  const { found: project, notFound } = await requireOwnedProject({
    internalKey,
    userId,
    projectId: data.projectId,
  });
  if (notFound) return refuse(notFound);

  const sync = project.githubSync;
  if (!sync) {
    return refuse(NextResponse.json({ error: "Export this project to GitHub first" }, { status: 400 }));
  }

  const token = await getGithubToken(userId);
  if (!token) return refuse(githubNotLinkedResponse());

  // By default Octokit waits out a rate limit, up to an hour, before it answers.
  const octokit = new Octokit({ auth: token, throttle: { enabled: false }, retry: { enabled: false } });
  return { found: { data, internalKey, octokit, project, sync, token, userId }, refused: undefined };
}
