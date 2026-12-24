import { NextResponse } from "next/server";
import { Octokit } from "octokit";
import type { z } from "zod";

import type { Doc } from "../../../../convex/_generated/dataModel";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { parseJsonBody } from "@/lib/parse-json-body";
import { type RateLimitConfig, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { getGithubToken, githubNotLinkedResponse } from "./github-token";
import { requireOwnedProject } from "./require-owned-project";

/**
 * What every route about a project's GitHub repositories does first: sign-in,
 * rate limit, input, ownership, `check` and GitHub account, in that order.
 *
 *   const { found, refused } = await openProject(request, schema, LIMIT);
 *   if (refused) return refused;
 */
export async function openProject<S extends z.ZodType<{ projectId: string }>>(
  request: Request,
  schema: S,
  limit: RateLimitConfig,
  /** Refuses the project, or answers undefined. */
  check: (project: Doc<"projects">) => Response | undefined = () => undefined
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

  const refused = check(project);
  if (refused) return refuse(refused);

  const token = await getGithubToken(userId);
  if (!token) return refuse(githubNotLinkedResponse());

  // By default Octokit waits out a rate limit, up to an hour, before it answers.
  const octokit = new Octokit({ auth: token, throttle: { enabled: false }, retry: { enabled: false } });
  return { found: { data, internalKey, octokit, project, token, userId }, refused: undefined };
}

/** The same for a route about the project's own repository, which must be linked. */
export async function openLinkedProject<S extends z.ZodType<{ projectId: string }>>(
  request: Request,
  schema: S,
  limit: RateLimitConfig
) {
  const { found, refused } = await openProject(request, schema, limit, ({ githubSync }) =>
    githubSync ? undefined : NextResponse.json({ error: "Export this project to GitHub first" }, { status: 400 })
  );
  if (refused) return { found: undefined, refused };
  return { found: { ...found, sync: found.project.githubSync! }, refused: undefined };
}
