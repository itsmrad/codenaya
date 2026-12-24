import { NextResponse } from "next/server";
import { z } from "zod";

import { botNotFound, requireBotRequest } from "@/features/bots/server/bot-route";
import { newHookSecret } from "@/features/bots/server/event-check";
import { convex } from "@/lib/convex-client";
import { parseJsonBody } from "@/lib/parse-json-body";
import { BOT_HOOK_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { api } from "../../../../../../convex/_generated/api";

const requestSchema = z.object({ kind: z.enum(["bearer", "signature"]) });

/**
 * PUT /api/bots/:botId/hook creates the bot's web address, or replaces the
 * secret of the one it has. The only answer that ever holds the secret.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ botId: string }> }) {
  const { ownerId, internalKey, refused } = await requireBotRequest();
  if (refused) return refused;

  const rateLimit = checkRateLimit(ownerId, BOT_HOOK_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  try {
    const { botId } = await params;
    const { secret, check } = await newHookSecret(data.kind);
    const hookId = await convex.mutation(api.botEvents.setHook, { internalKey, ownerId, botId, check });
    return NextResponse.json({ hookId, secret }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return botNotFound(error);
  }
}
