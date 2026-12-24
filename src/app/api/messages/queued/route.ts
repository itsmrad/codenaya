import { NextResponse } from "next/server";
import { z } from "zod";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { startQueued } from "@/features/conversations/server/start-queued";
import { convex } from "@/lib/convex-client";
import { parseJsonBody } from "@/lib/parse-json-body";
import { AGENT_MESSAGE_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { api } from "../../../../../convex/_generated/api";

// Seconds, as for POST /api/messages.
export const maxDuration = 60;

const requestSchema = z.object({ queuedId: z.string() });

/** "Send now" on a waiting message (ADR 0020): it starts, or goes on waiting for the run that is going. */
export async function POST(request: Request) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;

  const rateLimit = checkRateLimit(userId, AGENT_MESSAGE_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) return NextResponse.json({ error: "Internal key not configured" }, { status: 500 });

  const { data, invalid } = await parseJsonBody(request, requestSchema);
  if (invalid) return invalid;

  const queued = await convex.query(api.messageQueue.projectOf, { internalKey, ownerId: userId, queuedId: data.queuedId });
  return (
    (queued && (await startQueued({ internalKey, ...queued }))) ??
    NextResponse.json({ error: "This message is no longer waiting.", code: "not_found" }, { status: 404 })
  );
}
