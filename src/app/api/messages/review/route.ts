import { NextResponse } from "next/server";
import { z } from "zod";

import { AI_NOT_CONFIGURED_MESSAGE } from "@/features/ai-providers/server/platform-model";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { reviewRun } from "@/features/conversations/server/review-run";
import { parseJsonBody } from "@/lib/parse-json-body";
import { RUN_REPORT_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import type { Id } from "../../../../../convex/_generated/dataModel";

/** One model call reads the whole diff: `askModel` gives up at 100 s. */
export const maxDuration = 120;

const requestSchema = z.object({ messageId: z.string().min(1).max(64) });

/** POST /api/messages/review: has another model check a finished run, which `runReports.get` then shows. */
export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const rateLimit = checkRateLimit(userId, RUN_REPORT_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    return NextResponse.json({ error: AI_NOT_CONFIGURED_MESSAGE, code: "ai_not_configured" }, { status: 503 });
  }
  return reviewRun({ internalKey, userId, messageId: data.messageId as Id<"messages"> });
}
