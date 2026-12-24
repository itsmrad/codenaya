import { RequestError } from "octokit";
import { NextResponse } from "next/server";

import type { GithubSync } from "./github-pull-request";
import { visibleText } from "../utils/github-files";
import { githubNotLinkedResponse } from "./github-token";
import { userMessage } from "./user-error";

/** A GitHub API failure as a message for the user, or null for anything else. */
export function githubFailure(error: unknown, { repo, branch }: { repo: string; branch?: string }) {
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
        error: `Couldn't read ${repo}${branch ? ` (${branch})` : ""} on GitHub. It may have been renamed or deleted, or your account lost access.`,
      },
      { status: error.status }
    );
  }
  return null;
}

/** Our own refusal, written for the user, or else GitHub's. */
export function refusalResponse(error: unknown, sync: GithubSync) {
  const message = error instanceof Error ? userMessage(error) : undefined;
  return message ? NextResponse.json({ error: message }, { status: 409 }) : githubRefusal(error, sync);
}

/** What a GraphQL call throws when GitHub answers with errors. octokit doesn't export its class. */
const graphqlErrors = (error: unknown) =>
  error instanceof Error && error.name === "GraphqlResponseError"
    ? (error as Error & { errors?: { type?: string; message: string }[] }).errors ?? []
    : null;

/** GitHub's own reason, without the link to its API docs. */
const reason = (message: string) =>
  visibleText(message.replace(/ - https:\/\/docs\.github\.com\S*$/, "")).trim().slice(0, 300);

/**
 * Any refusal by GitHub as an answer for the user, with GitHub's reason when it
 * understood the request and said no. Rethrows what did not come from GitHub.
 */
export function githubRefusal(error: unknown, sync: GithubSync) {
  const answer = (message: string, status: number) => NextResponse.json({ error: message }, { status });
  const forbidden = `GitHub didn't allow this on ${sync.repo}. Check that your account may do it, or reconnect GitHub in your account settings.`;

  const errors = graphqlErrors(error);
  if (errors) {
    const [first] = errors;
    if (first?.type === "RATE_LIMITED") {
      return answer("GitHub's rate limit was reached. Try again in a few minutes.", 429);
    }
    if (first?.type === "NOT_FOUND") {
      return answer(`GitHub couldn't find this on ${sync.repo}. It may have been deleted, or your account lost access.`, 404);
    }
    if (first?.type === "FORBIDDEN") return answer(forbidden, 403);
    return answer(`GitHub refused this: ${reason(first?.message ?? "no reason given")}`, 409);
  }
  if (!(error instanceof RequestError)) throw error;
  const known = githubFailure(error, sync);
  if (known?.status === 403) return answer(forbidden, 403);
  if (known) return known;
  if (error.status >= 400 && error.status < 500) {
    return answer(`GitHub refused this: ${reason(error.message)}`, 409);
  }
  return answer("GitHub couldn't be reached. Try again in a few minutes.", 502);
}
