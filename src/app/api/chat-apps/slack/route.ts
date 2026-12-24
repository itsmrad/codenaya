import { after } from "next/server";

import { isSignedBySlack, slackSigningSecret } from "@/features/chat-apps/server/slack-app";
import { runSlackCommand } from "@/features/chat-apps/server/slack-command";
import { slackReply } from "@/features/chat-apps/slack";

// Seconds, for the send that goes on after Slack has its answer: as long as the messages route.
export const maxDuration = 60;

/** Far above the longest command Slack sends. */
const MAX_BODY_BYTES = 64 * 1024;

/**
 * POST /api/chat-apps/slack: the slash command of the operator's Slack app.
 * There is no Codenaya session: Slack's signature says the request is real, and
 * the connected account says whose it is.
 */
export async function POST(request: Request) {
  const secret = slackSigningSecret();
  if (!secret) return new Response("Not found", { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return new Response("Too large", { status: 413 });
  const body = Buffer.from(await request.arrayBuffer());
  if (body.length > MAX_BODY_BYTES) return new Response("Too large", { status: 413 });
  // Before anything in the body is read.
  if (!isSignedBySlack({ secret, body, headers: request.headers })) return new Response("Invalid signature", { status: 401 });

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) {
    console.error("[chat-apps] CODENAYA_CONVEX_INTERNAL_KEY is not set");
    return new Response("Server is not configured", { status: 500 });
  }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : new URL(request.url).origin);

  const { text, work } = await runSlackCommand({
    internalKey, appUrl: appUrl.replace(/\/+$/, ""), form: new URLSearchParams(body.toString("utf8")),
  });
  if (work) after(work);
  return Response.json(slackReply(text));
}
