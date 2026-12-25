import { NextResponse } from "next/server";

import { EVENT_BODY_MAX_LENGTH, EVENT_MAX_BYTES } from "@/features/bots/limits";
import { eventIdOf, isFromSender, sha256 } from "@/features/bots/server/event-check";
import { readBoundedBody } from "@/features/billing/server/bounded-body";
import { detectCredential } from "@/features/integrations/credential-guard";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { BOT_EVENT_RATE_LIMIT, BOT_EVENT_REFUSED_RATE_LIMIT, checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

import { api } from "../../../../../convex/_generated/api";

const answer = (status: number, body: object, headers?: HeadersInit) => NextResponse.json(body, { status, headers });

/**
 * POST /api/bot-events/:hookId: another service tells a bot that something
 * happened (ADR 0017). There is no session: the address's own secret or
 * signature is the check. It only stores the event and hands it to Inngest, so
 * it answers fast; whether the bot starts is decided there, by every limit.
 */
export async function POST(request: Request, { params }: { params: Promise<{ hookId: string }> }) {
  const { hookId } = await params;
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey) return answer(500, { error: "Internal key not configured" });

  // One answer for no such address, bots switched off and a wrong secret.
  const unknown = () => answer(401, { error: "Unknown address or wrong secret." });
  const check = await convex.query(api.botEvents.checkOf, { internalKey, hookId });
  // Before the limit: made-up addresses would push other users' counts out of it.
  if (!check) return unknown();

  // A call that doesn't prove who sent it has its own limit, so it never uses up the sender's.
  const refuse = (response: Response) => {
    const rateLimit = checkRateLimit(hookId, BOT_EVENT_REFUSED_RATE_LIMIT);
    return rateLimit.allowed ? response : rateLimitedResponse(rateLimit);
  };
  const bytes = await readBoundedBody(request, EVENT_MAX_BYTES);
  if (!bytes) return refuse(answer(413, { error: `The body can be at most ${EVENT_MAX_BYTES / 1024} KB.` }));
  if (!(await isFromSender(check, request.headers, bytes))) return refuse(unknown());

  const rateLimit = checkRateLimit(hookId, BOT_EVENT_RATE_LIMIT);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);

  const type = request.headers.get("x-github-event");
  // GitHub's test of a new webhook.
  if (type === "ping") return answer(200, { received: true });

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replaceAll("\0", "");
  } catch {
    return answer(400, { error: "The body must be UTF-8 text." });
  }
  // As in the chat: a secret must not reach the model or stay in the database.
  if (detectCredential(text).detected) {
    return answer(422, { error: "The body holds a credential, so it was not stored and started nothing." });
  }
  const content = [type && /^[\w.-]{1,64}$/.test(type) ? `Event: ${type}` : "", text.trim()].filter(Boolean).join("\n");

  const id = eventIdOf(request.headers);
  const received = await convex.mutation(api.botEvents.receive, {
    internalKey, hookId,
    key: id ? `id:${sha256(id)}` : `body:${sha256(content)}`,
    hasId: id !== undefined,
    body: content.slice(0, EVENT_BODY_MAX_LENGTH),
    cut: content.length > EVENT_BODY_MAX_LENGTH,
  });
  switch (received.state) {
    case "gone":
      return unknown();
    case "limited":
      return answer(429, { error: "Too many events in a minute." }, { "Retry-After": "60" });
    case "known":
      return answer(202, { received: true });
  }

  try {
    // The fixed id: an event sent again starts one function run.
    await inngest.send({ name: "bot/event-received", id: `bot-event-${received.eventId}`, data: { eventId: received.eventId } });
  } catch (error) {
    console.error("[bots] an event couldn't be handed on", { eventId: received.eventId }, error);
    // It is stored: the sender's next try goes on with it.
    return answer(503, { error: "Codenaya can't take events right now. Send it again." }, { "Retry-After": "60" });
  }
  return answer(202, { received: true });
}
