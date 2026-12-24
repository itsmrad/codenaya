import { z } from "zod";
import { NextResponse } from "next/server";

import { MAX_PICKED_FILES } from "@/features/projects/constants";
import type { UnsentFiles } from "@/features/projects/git-tools";
import { currentFiles, unsentChanges } from "@/features/projects/inngest/push-to-github";
import { discardChange } from "@/features/projects/server/git-tools";
import { refusalResponse } from "@/features/projects/server/github-failure";
import { settleStoredSync } from "@/features/projects/server/github-pull-request";
import { openLinkedProject } from "@/features/projects/server/github-route";
import { GITHUB_CHANGES_RATE_LIMIT } from "@/lib/rate-limit";

import { isPrivatePath } from "../../../../../convex/projectTransfer";

export const maxDuration = 60;

const requestSchema = z.object({
  projectId: z.string(),
  // Set to put this one file back as it is on GitHub.
  discard: z.string().min(1).max(1024).optional(),
});

/**
 * POST /api/github/changes: the files that differ from the last commit sent, as
 * `UnsentFiles`. With `discard`, puts one of them back instead.
 */
export async function POST(request: Request) {
  const { found, refused } = await openLinkedProject(request, requestSchema, GITHUB_CHANGES_RATE_LIMIT);
  if (refused) return refused;
  const { data: { discard }, internalKey, octokit, project, sync } = found;

  if (discard !== undefined) {
    if (isPrivatePath(discard)) {
      return NextResponse.json({ error: "This file is never sent to GitHub, so there is nothing to put back." }, { status: 400 });
    }
    if (project.exportStatus === "exporting") {
      return NextResponse.json({ error: "A sync with GitHub is in progress. Try again once it is done." }, { status: 409 });
    }
  }

  try {
    // A merged or closed pull request changes what counts as already sent.
    const settled = await settleStoredSync(octokit, internalKey, project._id, sync);
    if (discard !== undefined) {
      await discardChange(octokit, internalKey, project._id, settled, discard);
      return NextResponse.json({ success: true });
    }
    const files = await unsentChanges(octokit, settled, await currentFiles(internalKey, project._id));
    const answer: UnsentFiles = { files: files.slice(0, MAX_PICKED_FILES), total: files.length };
    return NextResponse.json(answer);
  } catch (error) {
    return refusalResponse(error, sync);
  }
}
