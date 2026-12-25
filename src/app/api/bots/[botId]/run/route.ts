import { NextResponse } from "next/server";
import { z } from "zod";

import { botNotFound, requireBotRequest } from "@/features/bots/server/bot-route";
import { startBotRun } from "@/features/bots/server/start-bot-run";
import { parseJsonBody } from "@/lib/parse-json-body";
import { AGENT_MESSAGE_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

export const maxDuration = 60;

const requestSchema = z.object({
  /** One per click, and the same one on a retry of it. */
  requestId: z.string().min(1).max(100),
  /** Only reads files, to show what the bot would do. */
  trial: z.literal(true).optional(),
});

/** POST /api/bots/:botId/run starts a bot by hand. */
export async function POST(request: Request, { params }: { params: Promise<{ botId: string }> }) {
  const { ownerId, internalKey, refused } = await requireBotRequest();
  if (refused) return refused;

  // Shared with chat messages: each of them starts a full agent run.
  const rateLimit = checkRateLimit(ownerId, AGENT_MESSAGE_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  try {
    const { botId } = await params;
    const start = await startBotRun({
      internalKey, botId, ownerId, dedupeKey: `manual:${data.requestId}`, trigger: "manual", trial: data.trial,
    });
    return start.started
      ? NextResponse.json({ success: true, runId: start.runId, messageId: start.messageId })
      : NextResponse.json({ error: start.error, code: start.code }, { status: start.status });
  } catch (error) {
    return botNotFound(error);
  }
}
