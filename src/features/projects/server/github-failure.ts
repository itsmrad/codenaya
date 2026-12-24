import { RequestError } from "octokit";
import { NextResponse } from "next/server";

import type { GithubSync } from "./github-pull-request";
import { githubNotLinkedResponse } from "./github-token";

/** A GitHub API failure as a message for the user, or null for anything else. */
export function githubFailure(error: unknown, sync: GithubSync) {
  if (!(error instanceof RequestError)) return null;
  const rateLimited =
    error.status === 429 ||
    (error.status === 403 &&
      (error.response?.headers["x-ratelimit-remaining"] === "0" || /rate limit/i.test(error.message)));
  if (rateLimited) {
    return NextResponse.json(
      { error: "GitHub's rate limit was reached. Try again in a few minutes." },
      { status: 429 }
    );
  }
  if (error.status === 401) {
    return githubNotLinkedResponse(
      "GitHub rejected your sign-in. Reconnect GitHub in your account settings."
    );
  }
  if (error.status === 403 || error.status === 404) {
    return NextResponse.json(
      {
        error: `Couldn't read ${sync.repo} (${sync.branch}) on GitHub. It may have been renamed or deleted, or your account lost access.`,
      },
      { status: error.status }
    );
  }
  return null;
}
