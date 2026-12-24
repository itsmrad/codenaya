import { z } from "zod";
import { Octokit, RequestError } from "octokit";
import { NextResponse } from "next/server";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { NO_GITHUB_REPOSITORY } from "@/features/projects/constants";
import { githubFailure } from "@/features/projects/server/github-failure";
import {
  getGithubToken,
  githubNotLinkedResponse,
} from "@/features/projects/server/github-token";
import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import {
  type GithubIssueList,
  MAX_ISSUES_LISTED,
  MAX_ISSUE_SEARCH_LENGTH,
  issueSearchQuery,
  toGithubIssues,
} from "@/features/projects/utils/github-issues";
import { parseGithubRepo } from "@/features/projects/utils/github-repo";
import { parseJsonBody } from "@/lib/parse-json-body";
import {
  GITHUB_ISSUES_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";

const requestSchema = z.object({
  projectId: z.string(),
  // Another repository than the linked one. Read with the user's own GitHub access.
  repo: z.string().max(300).optional(),
  search: z.string().max(MAX_ISSUE_SEARCH_LENGTH).optional(),
});

/** One page of GitHub's issue list, which has pull requests in it too. */
const PAGE_SIZE = 100;

/**
 * POST /api/github/issues: the newest open issues of the project's repository,
 * or those with the searched words, as `GithubIssueList`. Reads only.
 */
export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const rateLimit = checkRateLimit(userId, GITHUB_ISSUES_RATE_LIMIT);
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

  const slug = data.repo === undefined ? project.githubSync?.repo : parseGithubRepo(data.repo);
  if (!slug) {
    return NextResponse.json(
      slug === null
        ? { error: "Enter a GitHub repository like owner/name." }
        : { error: "This project isn't linked to a GitHub repository.", code: NO_GITHUB_REPOSITORY },
      { status: 400 }
    );
  }

  const token = await getGithubToken(userId);
  if (!token) return githubNotLinkedResponse();

  // By default Octokit waits out a rate limit, up to an hour, before it answers.
  const octokit = new Octokit({ auth: token, throttle: { enabled: false }, retry: { enabled: false } });
  const [owner, repo] = slug.split("/");
  const query = issueSearchQuery(slug, data.search ?? "");
  try {
    if (query) {
      const { data: found } = await octokit.rest.search.issuesAndPullRequests({
        q: query, sort: "created", order: "desc", per_page: MAX_ISSUES_LISTED,
      });
      return NextResponse.json({
        repo: slug, issues: toGithubIssues(found.items), more: found.total_count > MAX_ISSUES_LISTED,
      } satisfies GithubIssueList);
    }
    const { data: found } = await octokit.rest.issues.listForRepo({
      owner, repo, state: "open", sort: "created", direction: "desc", per_page: PAGE_SIZE,
    });
    return NextResponse.json({
      repo: slug,
      issues: toGithubIssues(found),
      more: found.length === PAGE_SIZE || found.filter((issue) => !issue.pull_request).length > MAX_ISSUES_LISTED,
    } satisfies GithubIssueList);
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    const failure = githubFailure(error, { repo: slug });
    if (failure) return failure;
    if (error.status === 410) {
      return NextResponse.json({ error: `Issues are turned off for ${slug} on GitHub.` }, { status: 404 });
    }
    // Search answers this for a repository it can't find.
    if (error.status === 422) {
      return NextResponse.json(
        { error: `GitHub can't search ${slug}. It may have been renamed or deleted, or your account lost access.` },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { error: "GitHub couldn't be reached. Try again in a few minutes." },
      { status: 502 }
    );
  }
}
