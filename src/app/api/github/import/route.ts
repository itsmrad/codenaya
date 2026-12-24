import { z } from "zod";
import { NextResponse, after } from "next/server";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { parseJsonBody } from "@/lib/parse-json-body";
import {
  GITHUB_BRANCHES_RATE_LIMIT,
  GITHUB_IMPORT_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";

import { convex } from "@/lib/convex-client";
import { inngest } from "@/inngest/client";
import {
  getGithubToken,
  githubNotLinkedResponse,
  isPublicGithubRepo,
} from "@/features/projects/server/github-token";
import { githubBranchExists, listGithubBranches } from "@/features/projects/server/github-branches";
import { parseGithubBranch, parseGithubRepo } from "@/features/projects/utils/github-repo";
import { IMPORT_DISPATCH_FAILED } from "@/features/projects/constants";

import { api } from "../../../../../convex/_generated/api";

const requestSchema = z.object({
  url: z.string(),
  branch: z.string().optional(),
});

const missingRepoMessage =
  "This repository is private or doesn't exist. Connect GitHub to import private repositories.";

async function githubAccess(userId: string, owner: string, repo: string) {
  const token = await getGithubToken(userId);
  if (token) return { token, denied: undefined };
  if (await isPublicGithubRepo(owner, repo)) return { token: null, denied: undefined };
  return { token: null, denied: githubNotLinkedResponse(missingRepoMessage) };
}

/** GET /api/github/import?url= : branches for the import picker. */
export async function GET(request: Request) {
  const { userId, unauthorized } = await requireUserId();

  if (unauthorized) {
    return unauthorized;
  }

  const rateLimit = checkRateLimit(userId, GITHUB_BRANCHES_RATE_LIMIT);
  if (!rateLimit.allowed) {
    return rateLimitedResponse(rateLimit);
  }

  const slug = parseGithubRepo(new URL(request.url).searchParams.get("url") ?? "");
  if (!slug) {
    return NextResponse.json({ error: "Invalid GitHub URL" }, { status: 400 });
  }

  const [owner, repo] = slug.split("/");
  const { token, denied } = await githubAccess(userId, owner, repo);
  if (denied) return denied;

  try {
    const listed = await listGithubBranches(owner, repo, token);
    if (!listed) {
      return NextResponse.json(
        { error: `Couldn't find ${owner}/${repo} on GitHub.` },
        { status: 404 },
      );
    }
    return NextResponse.json(listed);
  } catch (error) {
    console.error("[github-import] Failed to list branches", error);
    return NextResponse.json({ error: "Couldn't load branches from GitHub." }, { status: 502 });
  }
}

export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();

  if (unauthorized) {
    return unauthorized;
  }

  const rateLimit = checkRateLimit(userId, GITHUB_IMPORT_RATE_LIMIT);
  if (!rateLimit.allowed) {
    return rateLimitedResponse(rateLimit);
  }

  const { data, invalid } = await parseJsonBody(request, requestSchema);

  if (invalid) {
    return invalid;
  }

  const { url } = data;

  const slug = parseGithubRepo(url);

  if (!slug) {
    return NextResponse.json({ error: "Invalid GitHub URL" }, { status: 400 });
  }

  const [owner, repo] = slug.split("/");
  // https://github.com/itsmrad/codenaya
  // { owner: "itsmrad", repo: "codenaya" }

  let branch: string | undefined;
  if (data.branch !== undefined) {
    const parsed = parseGithubBranch(data.branch);
    if (!parsed) {
      return NextResponse.json({ error: "Invalid branch name" }, { status: 400 });
    }
    branch = parsed;
  }

  // Checked here for a clear error; the job looks the token up itself (#211).
  // Public repos import without a linked account (#364).
  const { token, denied } = await githubAccess(userId, owner, repo);
  if (denied) return denied;

  if (branch) {
    try {
      if (!(await githubBranchExists(owner, repo, token, branch))) {
        return NextResponse.json(
          { error: `That branch is gone from ${owner}/${repo}. Pick another branch and import again.` },
          { status: 404 },
        );
      }
    } catch (error) {
      console.error("[github-import] Failed to check the branch", error);
      return NextResponse.json({ error: "Couldn't check that branch on GitHub." }, { status: 502 });
    }
  }

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;

  if (!internalKey) {
    return NextResponse.json(
      { error: "Server configuration error" },
      { status: 500 }
    );
  }

  const { projectId, dispatchCheckId } = await convex.mutation(api.system.createImportProject, {
    internalKey,
    name: repo,
    ownerId: userId,
  });

  // Best effort, and only after the response: the import has started, so a slow
  // Convex must not hold up the answer. The job cancels the check itself too.
  const confirmDispatch = async () => {
    try {
      await convex.mutation(api.projects.confirmImportDispatch, { internalKey, dispatchCheckId });
    } catch (error) {
      console.error("[github-import] Failed to cancel the dispatch check", error);
    }
  };

  // Same id on a resend: Inngest drops the duplicate instead of starting a second job.
  const eventId = `github-import-${projectId}`;
  let event;
  try {
    event = await inngest.send({
      id: eventId,
      name: "github/import.repo",
      data: {
        owner,
        repo,
        projectId,
        userId,
        dispatchCheckId,
        ...(branch && { branch }),
      },
    });
  } catch (error) {
    // The reply can be lost after Inngest accepted the event, so ask Convex
    // whether the job already started before telling the user to import again.
    console.error("[github-import] Failed to dispatch the import", error);
    let started = false;
    try {
      ({ started } = await convex.mutation(api.projects.settleImportDispatch, {
        internalKey,
        projectId,
      }));
    } catch (settleError) {
      console.error("[github-import] Failed to settle the import dispatch", settleError);
    }
    if (started) {
      after(confirmDispatch);
      return NextResponse.json({
        success: true,
        projectId,
        eventId,
      });
    }
    return NextResponse.json(
      { error: IMPORT_DISPATCH_FAILED, code: "dispatch_failed", projectId },
      { status: 502 },
    );
  }

  after(confirmDispatch);

  return NextResponse.json({ 
    success: true, 
    projectId, 
    eventId: event.ids[0]
  });
};
