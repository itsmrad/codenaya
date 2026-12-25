import { NextResponse } from "next/server";
import { z } from "zod";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { PICTURE_FAILED, isPinnedPagesEnabled } from "@/features/pinned-pages/pinned-pages";
import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { errorLabel, getAppError } from "@/lib/convex-error";
import { parseJsonBody } from "@/lib/parse-json-body";
import { PINNED_PAGE_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";

const requestSchema = z.object({ projectId: z.string(), path: z.string().min(1).max(1000) });

/** POST /api/pinned-pages: pins a page of the app, or asks for a new picture of a pinned one. The window reads the rest from Convex. */
export async function POST(request: Request) {
  if (!isPinnedPagesEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const rateLimit = checkRateLimit(userId, PINNED_PAGE_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) return NextResponse.json({ error: "Server configuration error" }, { status: 500 });

  const { found: project, notFound } = await requireOwnedProject({ internalKey, userId, projectId: data.projectId });
  if (notFound) return notFound;

  let pinId;
  try {
    pinId = await convex.mutation(api.pinnedPages.start, { internalKey, ownerId: userId, projectId: project._id, path: data.path });
  } catch (error) {
    const known = getAppError(error);
    if (!known) throw error;
    return NextResponse.json({ error: known.message, code: known.code.toLowerCase() }, { status: 400 });
  }
  if (!pinId) return NextResponse.json({ success: true });

  try {
    await inngest.send({ name: "pinned-page/picture", data: { pinId, userId } });
  } catch (error) {
    console.error("[pinned-pages] could not start a picture", errorLabel(error));
    await convex.mutation(api.pinnedPages.finish, { internalKey, pinId, result: { note: PICTURE_FAILED } });
    return NextResponse.json({ error: PICTURE_FAILED, code: "dispatch_failed" }, { status: 502 });
  }
  return NextResponse.json({ success: true });
}
