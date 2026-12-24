import { z } from "zod";

import { requireUserId } from "@/features/auth/server/require-user-id";
import {
  DETAIL_KEYS,
  MAX_REPORT_DETAIL_LENGTH,
  MAX_REPORT_MESSAGE_LENGTH,
  MAX_REPORT_REQUEST_ID_LENGTH,
} from "@/features/feedback/report";
import { convex } from "@/lib/convex-client";
import { parseJsonBody } from "@/lib/parse-json-body";
import { FEEDBACK_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";

const requestSchema = z.object({
  message: z.string().trim().min(1).max(MAX_REPORT_MESSAGE_LENGTH),
  details: z.partialRecord(z.enum(DETAIL_KEYS), z.string().max(MAX_REPORT_DETAIL_LENGTH)),
  pictureId: z.string().max(100).optional(),
  requestId: z.string().min(1).max(MAX_REPORT_REQUEST_ID_LENGTH).optional(),
});

/** POST /api/feedback: a problem report from the user menu. */
export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const rateLimit = checkRateLimit(userId, FEEDBACK_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    console.error("[feedback] CODENAYA_CONVEX_INTERNAL_KEY is not set");
    return Response.json({ error: "Server is not configured" }, { status: 500 });
  }

  const rejected = await convex.mutation(api.feedback.create, { internalKey, userId, ...data });
  if (rejected) return Response.json({ error: rejected }, { status: 400 });
  return Response.json({ ok: true });
}
