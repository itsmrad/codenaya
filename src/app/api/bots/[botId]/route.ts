import { NextResponse } from "next/server";

import { botNotFound, requireBotRequest } from "@/features/bots/server/bot-route";
import { cancelStoppedRuns } from "@/features/bots/server/stop-bot-runs";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";

// The cancel events' retries, as in /api/messages/cancel.
export const maxDuration = 60;

/** DELETE /api/bots/:botId deletes a bot and stops its run. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ botId: string }> }) {
  const { ownerId, internalKey, refused } = await requireBotRequest();
  if (refused) return refused;

  try {
    const { botId } = await params;
    await cancelStoppedRuns(internalKey, await convex.mutation(api.bots.remove, { internalKey, ownerId, botId }));
    return NextResponse.json({ success: true });
  } catch (error) {
    return botNotFound(error);
  }
}
