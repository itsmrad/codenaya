import { NextResponse } from "next/server";
import { z } from "zod";

import { botNotFound, requireBotRequest } from "@/features/bots/server/bot-route";
import { startBotRun } from "@/features/bots/server/start-bot-run";
import { convex } from "@/lib/convex-client";
import { parseJsonBody } from "@/lib/parse-json-body";
import { AGENT_MESSAGE_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { api } from "../../../../../../../convex/_generated/api";

export const maxDuration = 60;

/** One id per click, and the same one on a retry of it. */
const requestSchema = z.object({ requestId: z.string().min(1).max(100) });

/** POST /api/bots/pipelines/:pipelineId/run starts the first bot of a pipeline, by hand only. */
export async function POST(request: Request, { params }: { params: Promise<{ pipelineId: string }> }) {
  const { ownerId, internalKey, refused } = await requireBotRequest();
  if (refused) return refused;
  const rateLimit = checkRateLimit(ownerId, AGENT_MESSAGE_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);
  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  try {
    const { pipelineId } = await params;
    const begun = await convex.mutation(api.botPipelines.begin, { internalKey, ownerId, pipelineId, requestId: data.requestId });
    if ("refused" in begun) return NextResponse.json({ error: begun.refused, code: "pipeline_refused" }, { status: 409 });
    const { pipelineRunId, botId } = begun;
    const start = await startBotRun({
      internalKey, ownerId, botId, pipelineRunId, dedupeKey: `pipeline:${pipelineRunId}`, trigger: "manual",
    });
    if (start.started) return NextResponse.json({ runId: pipelineRunId });
    await convex.mutation(api.botPipelines.discard, { internalKey, pipelineRunId });
    return NextResponse.json({ error: start.error, code: start.code }, { status: start.status });
  } catch (error) {
    return botNotFound(error);
  }
}
