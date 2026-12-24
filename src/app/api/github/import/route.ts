import { z } from "zod";
import { NextResponse, after } from "next/server";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { parseJsonBody } from "@/lib/parse-json-body";
import {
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
import { parseGithubRepo } from "@/features/projects/utils/github-repo";
import { IMPORT_DISPATCH_FAILED } from "@/features/projects/constants";

import { api } from "../../../../../convex/_generated/api";

const requestSchema = z.object({
  url: z.string(),
});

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

  // Checked here for a clear error; the job looks the token up itself (#211).
  // Public repos import without a linked account (#364).
  if (!(await getGithubToken(userId)) && !(await isPublicGithubRepo(owner, repo))) {
    return githubNotLinkedResponse(
      "This repository is private or doesn't exist. Connect GitHub to import private repositories."
    );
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
