import { NextResponse } from "next/server";
import { z } from "zod";

import { botNotFound, requireBotRequest } from "@/features/bots/server/bot-route";
import { cancelStoppedRuns } from "@/features/bots/server/stop-bot-runs";
import { convex } from "@/lib/convex-client";
import { parseJsonBody } from "@/lib/parse-json-body";

import { api } from "../../../../../convex/_generated/api";

// The cancel events' retries, as in /api/messages/cancel.
export const maxDuration = 60;

const requestSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.enum(["run", "chain"]), runId: z.string() }),
  z.object({ scope: z.literal("all") }),
]);

/** POST /api/bots/stop stops one run, the chain it belongs to, or all of the user's bot runs. */
export async function POST(request: Request) {
  const { ownerId, internalKey, refused } = await requireBotRequest();
  if (refused) return refused;

  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  try {
    const owner = { internalKey, ownerId };
    const stopped = data.scope === "all"
      ? await convex.mutation(api.botRuns.stopAll, owner)
      : await convex.mutation(data.scope === "run" ? api.botRuns.stopRun : api.botRuns.stopChain, {
          ...owner, runId: data.runId,
        });
    await cancelStoppedRuns(internalKey, stopped);
    return NextResponse.json({ success: true, runIds: stopped.map(({ runId }) => runId) });
  } catch (error) {
    return botNotFound(error);
  }
}
