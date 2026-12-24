import { NextResponse } from "next/server";

import { detectCredential } from "@/features/integrations/credential-guard";
import { pullRequestActionSchema } from "@/features/projects/pull-request-review";
import { githubRefusal } from "@/features/projects/server/github-failure";
import { settleStoredSync } from "@/features/projects/server/github-pull-request";
import { actOnPullRequest } from "@/features/projects/server/github-review";
import { openLinkedProject } from "@/features/projects/server/github-route";
import { userMessage } from "@/features/projects/server/user-error";
import { GITHUB_PULL_REQUEST_RATE_LIMIT } from "@/lib/rate-limit";

/**
 * POST /api/github/pull-request/action: comments on, approves or merges a pull
 * request of the linked repository, as the user's GitHub account.
 */
export async function POST(request: Request) {
  const { found, refused } = await openLinkedProject(request, pullRequestActionSchema, GITHUB_PULL_REQUEST_RATE_LIMIT);
  if (refused) return refused;
  const { data: { number, action }, internalKey, octokit, project, sync } = found;

  // A comment may be public. The MCP rule takes any long file path for a key.
  if (
    action.type === "comment" &&
    detectCredential(action.body).matchedRules.some((rule) => rule !== "mcp-opaque-token")
  ) {
    return NextResponse.json(
      { error: "The comment contains what looks like a secret. Remove it, then try again.", code: "credential_detected" },
      { status: 422 }
    );
  }
  // A job may be adding commits to this very pull request.
  if ((action.type === "merge" || action.type === "autoMerge") && project.exportStatus === "exporting") {
    return NextResponse.json(
      { error: "A sync with GitHub is in progress. Merge once it is done." },
      { status: 409 }
    );
  }

  try {
    await actOnPullRequest(octokit, sync, number, action);
  } catch (error) {
    const message = error instanceof Error ? userMessage(error) : undefined;
    if (message) return NextResponse.json({ error: message }, { status: 409 });
    return githubRefusal(error, sync);
  }

  if (action.type === "merge" && number === sync.pullRequest?.number) {
    // It is merged either way: the next push, pull or look asks GitHub again.
    await settleStoredSync(octokit, internalKey, project._id, sync).catch((error) =>
      console.warn("[github-pull-request] couldn't save the merge:", error instanceof Error ? error.name : "unknown")
    );
  }
  return NextResponse.json({ success: true });
}
