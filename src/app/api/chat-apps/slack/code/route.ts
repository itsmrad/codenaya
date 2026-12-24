import { requireUserId } from "@/features/auth/server/require-user-id";
import { connectCodeHash, newConnectCode, slackSigningSecret } from "@/features/chat-apps/server/slack-app";
import { convex } from "@/lib/convex-client";
import { SLACK_CODE_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { api } from "../../../../../../convex/_generated/api";

/** POST /api/chat-apps/slack/code: a one-time code that connects the signed-in user's Slack account. */
export async function POST() {
  if (!slackSigningSecret()) return Response.json({ error: "Not found" }, { status: 404 });
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;
  const rateLimit = checkRateLimit(userId, SLACK_CODE_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    console.error("[chat-apps] CODENAYA_CONVEX_INTERNAL_KEY is not set");
    return Response.json({ error: "Server is not configured" }, { status: 500 });
  }
  const code = newConnectCode();
  await convex.mutation(api.chatApps.saveCode, { internalKey, userId, codeHash: connectCodeHash(code) });
  return Response.json({ code }, { headers: { "Cache-Control": "no-store" } });
}
