import { NextResponse } from "next/server";
import { z } from "zod";

import { botNotFound, requireBotRequest } from "@/features/bots/server/bot-route";
import { runHandoff } from "@/features/bots/server/hand-off";
import { PIPELINE_NOTE_MAX_LENGTH } from "@/features/bots/limits";
import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";
import { parseJsonBody } from "@/lib/parse-json-body";
import { AGENT_MESSAGE_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { api } from "../../../../../../../../convex/_generated/api";

export const maxDuration = 60;

const requestSchema = z.object({
  /** The stage the owner looked at. */
  runId: z.string().min(1).max(100),
  note: z.string().max(PIPELINE_NOTE_MAX_LENGTH).optional(),
  /** The same stage again, not the next one. */
  sendBack: z.literal(true).optional(),
});

/** POST /api/bots/pipelines/runs/:pipelineRunId/decide starts the next bot of a pipeline that waits, or the last one again. */
export async function POST(request: Request, { params }: { params: Promise<{ pipelineRunId: string }> }) {
  const { ownerId, internalKey, refused } = await requireBotRequest();
  if (refused) return refused;
  const rateLimit = checkRateLimit(ownerId, AGENT_MESSAGE_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);
  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  try {
    const { pipelineRunId } = await params;
    const decided = await convex.mutation(api.botPipelines.decide, { internalKey, ownerId, pipelineRunId, ...data });
    const start = decided && (await runHandoff({ internalKey, messageId: decided.messageId }));
    if (!start) return NextResponse.json({ error: "Nothing waits for your decision any more." }, { status: 409 });
    return start.started
      ? NextResponse.json({ success: true })
      : NextResponse.json({ error: start.error, code: start.code }, { status: start.status });
  } catch (error) {
    const appError = getAppError(error);
    if (appError?.code === "INVALID_ARGUMENT" || appError?.code === "LIMIT_EXCEEDED") {
      return NextResponse.json({ error: appError.message }, { status: 400 });
    }
    return botNotFound(error);
  }
}
