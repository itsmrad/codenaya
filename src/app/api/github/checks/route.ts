import { z } from "zod";
import { Octokit, RequestError } from "octokit";
import { NextResponse } from "next/server";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { githubFailure } from "@/features/projects/server/github-failure";
import {
  getGithubToken,
  githubNotLinkedResponse,
} from "@/features/projects/server/github-token";
import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import {
  commitChecksUrl,
  lastPushedSha,
  summarizeChecks,
} from "@/features/projects/utils/github-checks";
import { parseJsonBody } from "@/lib/parse-json-body";
import {
  GITHUB_CHECKS_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";

const requestSchema = z.object({
  projectId: z.string(),
  // Left out for the commit last sent.
  sha: z.string().regex(/^[0-9a-f]{40}$/).optional(),
});

/**
 * POST /api/github/checks: whether GitHub's automatic checks passed for the
 * last commit sent to the linked repository, or for `sha` there, as
 * `GithubChecks`. Reads only.
 */
export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const rateLimit = checkRateLimit(userId, GITHUB_CHECKS_RATE_LIMIT);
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

  const sync = project.githubSync;
  if (!sync) {
    return NextResponse.json({ error: "Export this project to GitHub first" }, { status: 400 });
  }

  const token = await getGithubToken(userId);
  if (!token) return githubNotLinkedResponse();

  // By default Octokit waits out a rate limit, up to an hour, before it answers.
  const octokit = new Octokit({ auth: token, throttle: { enabled: false }, retry: { enabled: false } });
  const [owner, repo] = sync.repo.split("/");
  const sha = data.sha ?? lastPushedSha(sync);
  const commit = { owner, repo, ref: sha, per_page: 100 };
  try {
    const [runs, statuses] = await Promise.all([
      octokit.paginate(octokit.rest.checks.listForRef, commit),
      octokit.paginate("GET /repos/{owner}/{repo}/commits/{ref}/status", commit, ({ data }) => data.statuses),
    ]);
    return NextResponse.json(
      summarizeChecks(runs, statuses, commitChecksUrl(sync.repo, sha))
    );
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    const failure = githubFailure(error, sync);
    if (failure?.status === 403) {
      return NextResponse.json(
        {
          error: `GitHub didn't allow reading the checks of ${sync.repo}. Ask its owner for access, or reconnect GitHub in your account settings.`,
        },
        { status: 403 }
      );
    }
    if (failure) return failure;
    if (error.status === 422) {
      return NextResponse.json(
        { error: "This commit is no longer on GitHub, so its checks can't be read." },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { error: "GitHub couldn't be reached. Try again in a few minutes." },
      { status: 502 }
    );
  }
}
