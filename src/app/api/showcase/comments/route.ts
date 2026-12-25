import { z } from "zod";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { MAX_COMMENT_LENGTH } from "@/features/showcase/comment";
import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";
import { parseJsonBody } from "@/lib/parse-json-body";
import { SHOWCASE_COMMENT_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { api } from "../../../../../convex/_generated/api";

const requestSchema = z.object({
  showcaseProjectId: z.string().min(1).max(100),
  body: z.string().trim().min(1).max(MAX_COMMENT_LENGTH),
});

/** POST /api/showcase/comments: a comment on a published project. */
export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const rateLimit = checkRateLimit(userId, SHOWCASE_COMMENT_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    console.error("[showcase-comments] CODENAYA_CONVEX_INTERNAL_KEY is not set");
    return Response.json({ error: "Server is not configured" }, { status: 500 });
  }

  try {
    await convex.mutation(api.showcaseComments.create, { internalKey, userId, ...data });
  } catch (error) {
    const refused = getAppError(error);
    if (!refused) throw error;
    return Response.json({ error: refused.message }, { status: refused.code === "NOT_FOUND" ? 404 : 400 });
  }
  return Response.json({ ok: true });
}
