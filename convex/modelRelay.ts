import { v } from "convex/values";

import { PLATFORM_PROVIDER_IDS } from "../src/features/ai-providers/platform";
import { AI_PROVIDERS, CHATGPT_PROVIDER } from "../src/features/ai-providers/registry";
import { chatGptFailure } from "../src/features/ai-providers/server/chatgpt/failures";
import { toResponsesRequest } from "../src/features/ai-providers/server/chatgpt/responses-request";
import {
  MAX_REQUEST_BYTES,
  RELAY_CLAIM_HEADER,
  RELAY_FAILED,
  RELAY_REFUSED_STATUS,
  type PlanClaim,
  type RelayClaim,
  type TurnClaim,
  openForRelay,
  readRelayClaim,
  relayFormat,
} from "../src/features/ai-providers/server/relay-claim";
import { StreamAssemblyError, type StreamFormat, createStreamAssembler } from "../src/features/ai-providers/server/stream-assembler";
import { createLiveTextWriter } from "../src/features/conversations/live-text-writer";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type ActionCtx, type QueryCtx, httpAction, internalMutation, query } from "./_generated/server";
import { validateInternalKey } from "./internalKey";
import { readCurrentReply } from "./liveText";

/**
 * The model relay: makes one model call for a run and streams it, so the chat can show the text
 * while it is written. The caller still gets what the provider's non-streaming call returns.
 *
 * An error status that arrives within `HEADERS_WAIT_MS` passes through. After that the relay has
 * answered 200 and sends whitespace, which JSON allows, until the reply is whole. A later failure
 * ends the body without JSON when a retry is worth it, else with an error body (`RELAY_FAILED`).
 *
 * It also makes every call on a user's ChatGPT plan (ADR 0025), without live text. Those have no
 * other way to go, so a refusal that a retry would meet again is an error body from the start.
 *
 * The provider key only passes through: headers, bodies and provider messages are never logged or stored.
 */

/** Convex runs 64 actions at once on our plan, shared with all others. */
export const MAX_OPEN_RELAYS = 24;
export const HEADERS_WAIT_MS = 10_000;
/** The platform cuts a response that stays silent for long. */
export const KEEP_ALIVE_MS = 10_000;
/** How often an open relay renews its slot and asks whether its reply still runs. */
export const RENEW_MS = 30_000;
/** Outlives a few missed renewals. */
export const SLOT_TTL_MS = 4 * RENEW_MS;
/** Well under `STALLED_RUN_MS`, after which old clients call a run stopped. */
export const HEARTBEAT_MS = 3 * 60_000;

// ─── Slots ───

async function hasRoom(ctx: QueryCtx, now: number) {
  const taken = await ctx.db
    .query("relaySlots")
    .withIndex("by_expiresAt", (q) => q.gt("expiresAt", now))
    .take(MAX_OPEN_RELAYS);
  return taken.length < MAX_OPEN_RELAYS;
}

/** Lets a run ask before it chooses the relay for a call. It reserves nothing, so `open` can still refuse. */
export const room = query({
  args: { internalKey: v.string(), now: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { internalKey, now }) => {
    validateInternalKey(internalKey);
    return await hasRoom(ctx, now);
  },
});

/**
 * Takes a slot for one call, or says why the relay won't make it. "ended" is also a claim that a newer turn or attempt has passed.
 * Without a turn the call belongs to no reply's live text, and the inference gate alone decides whether its run goes on.
 */
export const open = internalMutation({
  args: { messageId: v.id("messages"), turn: v.optional(v.number()), attempt: v.optional(v.number()) },
  returns: v.union(
    v.object({ slotId: v.id("relaySlots") }),
    v.object({ refusal: v.union(v.literal("ended"), v.literal("full")) }),
  ),
  handler: async (ctx, { messageId, turn, attempt }): Promise<{ slotId: Id<"relaySlots"> } | { refusal: "ended" | "full" }> => {
    if (turn !== undefined && attempt !== undefined && !(await readCurrentReply(ctx, { messageId, turn, attempt }))) return { refusal: "ended" };
    const now = Date.now();
    if (!(await hasRoom(ctx, now))) return { refusal: "full" };
    const dead = await ctx.db
      .query("relaySlots")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", now))
      .take(MAX_OPEN_RELAYS);
    for (const { _id } of dead) await ctx.db.delete("relaySlots", _id);
    return { slotId: await ctx.db.insert("relaySlots", { messageId, expiresAt: now + SLOT_TTL_MS }) };
  },
});

/** Keeps a slot. "stop" once the reply ended or a newer attempt took over: a caller that left is not always reported. */
export const renew = internalMutation({
  args: { slotId: v.id("relaySlots"), messageId: v.id("messages"), turn: v.optional(v.number()), attempt: v.optional(v.number()) },
  returns: v.union(v.literal("continue"), v.literal("stop")),
  handler: async (ctx, { slotId, messageId, turn, attempt }) => {
    if (turn !== undefined && attempt !== undefined && !(await readCurrentReply(ctx, { messageId, turn, attempt }))) return "stop";
    // Gone when renewals failed for so long that another relay removed it.
    if (await ctx.db.get("relaySlots", slotId)) {
      await ctx.db.patch("relaySlots", slotId, { expiresAt: Date.now() + SLOT_TTL_MS });
    }
    return "continue";
  },
});

/** Replies that start in the same second all write the slots, so some lose against Convex's own retries. */
export const OPEN_TRIES = 5;
/** The longest wait after the first try; it doubles with each. */
export const OPEN_WAIT_MS = 200;

/** The reply a call is for; with its turn and try when it also writes that reply's live text. */
type CallIds = { messageId: Id<"messages">; turn?: undefined; attempt?: undefined } | LiveIds;
interface LiveIds { messageId: Id<"messages">; turn: number; attempt: number }

/** Takes a slot, a few times over: failing here costs a run a whole Inngest retry, though no call was made. */
async function openSlot(ctx: ActionCtx, ids: CallIds) {
  for (let failed = 1; ; failed++) {
    try {
      return await ctx.runMutation(internal.modelRelay.open, ids);
    } catch (error) {
      if (failed === OPEN_TRIES) throw error;
      // Random, so those that met don't meet again.
      await new Promise((resolve) => setTimeout(resolve, Math.random() * OPEN_WAIT_MS * 2 ** (failed - 1)));
    }
  }
}

export const release = internalMutation({
  args: { slotId: v.id("relaySlots") },
  returns: v.null(),
  handler: async (ctx, { slotId }) => {
    if (await ctx.db.get("relaySlots", slotId)) await ctx.db.delete("relaySlots", slotId);
    return null;
  },
});

// ─── The provider call ───

const FORMATS: Record<TurnClaim["format"], { path: string; keyHeader: string; otherHeaders: string[]; body: object }> = {
  "openai-chat": {
    path: "/chat/completions",
    keyHeader: "authorization",
    otherHeaders: [],
    body: { stream: true, stream_options: { include_usage: true } },
  },
  anthropic: {
    path: "/messages",
    keyHeader: "x-api-key",
    otherHeaders: ["anthropic-version", "anthropic-beta"],
    body: { stream: true },
  },
};

/** The request's body, or null when it is no JSON object or too large. */
async function requestBody(request: Request): Promise<object | null> {
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES) return null;
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_REQUEST_BYTES) return null;
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  return typeof body !== "object" || body === null || Array.isArray(body) ? null : body;
}

const callTo = (url: string, headers: Record<string, string>, body: object) =>
  ({ url, init: { method: "POST", headers, body: JSON.stringify(body), redirect: "manual" as const } });

/** The call a request stands for, or null when it isn't one the relay makes. */
async function providerCall(request: Request, { provider, format }: TurnClaim) {
  if (!PLATFORM_PROVIDER_IDS.includes(provider) || relayFormat(provider) !== format) return null;
  const { path, keyHeader, otherHeaders, body: streaming } = FORMATS[format];
  if (!request.headers.get(keyHeader)) return null;
  const headers: Record<string, string> = { "content-type": "application/json" };
  for (const name of [keyHeader, ...otherHeaders]) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  const body = await requestBody(request);
  return body && callTo(`${AI_PROVIDERS[provider].baseUrl}${path}`, headers, { ...body, ...streaming });
}

/** The same on a user's ChatGPT plan, whose token only the claim has. */
async function planCall(request: Request, claim: PlanClaim, internalKey: string) {
  const token = await openForRelay(claim, internalKey);
  const body = token && await requestBody(request);
  return body
    ? callTo(`${claim.apiUrl}/responses`, { "content-type": "application/json", authorization: `Bearer ${token}` }, toResponsesRequest(body))
    : null;
}

// ─── Failures after the 200 ───

class ProviderStatusError extends Error {
  constructor(readonly status: number, readonly body?: unknown) {
    super(`The provider answered ${status}`);
  }
}

/** 422 is, at one provider, a reply the model got wrong. */
const RETRIABLE_CLIENT_ERRORS = [408, 409, 422, 425, 429];
const isFinalStatus = (status: number) => status >= 400 && status < 500 && !RETRIABLE_CLIENT_ERRORS.includes(status);
/** Error types of both formats that a second call would meet again. */
const FINAL_ERROR_TYPES = [
  "invalid_request_error", "authentication_error", "permission_error", "billing_error", "not_found_error", "request_too_large",
];

/** Codes for output the model wrote badly, sent with a type from the list above: another try can go well. */
const RETRIABLE_ERROR_CODES = ["tool_use_failed", "json_validate_failed"];

/** A short name for a failure, with no provider text in it, and whether another call would fail the same way. */
function describeFailure(error: unknown): { code: string; final: boolean } {
  if (error instanceof ProviderStatusError) return { code: String(error.status), final: isFinalStatus(error.status) };
  if (!(error instanceof StreamAssemblyError)) return { code: "connection", final: false };
  // A second reply this long costs as much again.
  if (error.code === "too_large") return { code: error.code, final: true };
  const { code, type, metadata } = (error.providerError ?? {}) as { code?: unknown; type?: unknown; metadata?: unknown };
  // A gateway may send a status as the code, with the provider's own error in `metadata`.
  const named = JSON.stringify([code, metadata]);
  const badOutput = RETRIABLE_ERROR_CODES.some((retriable) => named.includes(retriable));
  if (typeof code === "number") return { code: String(code), final: isFinalStatus(code) && !badOutput };
  return { code: error.code, final: FINAL_ERROR_TYPES.includes(String(type)) && !badOutput };
}

/** The same for a call on a ChatGPT plan, whose codes tell more than their status. */
function describePlanFailure(error: unknown): { code: string; final: boolean } {
  if (error instanceof ProviderStatusError) return chatGptFailure((error.body as { error?: unknown } | null)?.error, error.status);
  if (error instanceof StreamAssemblyError && error.code === "provider_error") return chatGptFailure(error.providerError);
  return describeFailure(error);
}

/** The shape both providers' parsers throw on, with this message. */
const failureBody = (code: string) =>
  JSON.stringify({ type: "error", error: { type: "relay_error", message: `${RELAY_FAILED}: ${code}` } });

// ─── The route ───

const refuse = (reason: string) => Response.json({ error: { code: `relay_${reason}` } }, { status: RELAY_REFUSED_STATUS });

export const relayModelCall = httpAction(async (ctx, request) => {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  const claim: RelayClaim | null = internalKey ? await readRelayClaim(request.headers.get(RELAY_CLAIM_HEADER), internalKey) : null;
  if (!internalKey || !claim) return refuse("claim");
  const plan = claim.provider === CHATGPT_PROVIDER ? claim : null;
  const call = claim.provider === CHATGPT_PROVIDER ? await planCall(request, claim, internalKey) : await providerCall(request, claim);
  if (!call) return refuse("request");
  const messageId = claim.messageId as Id<"messages">;
  const ids: CallIds = claim.provider === CHATGPT_PROVIDER ? { messageId } : { messageId, turn: claim.turn, attempt: claim.attempt };
  const slot = await openSlot(ctx, ids);
  if ("refusal" in slot) return refuse(slot.refusal);
  const releaseSlot = () => ctx.runMutation(internal.modelRelay.release, slot).catch(() => null);

  const abort = new AbortController();
  const response = fetch(call.url, { ...call.init, signal: abort.signal });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), HEADERS_WAIT_MS);
  });
  try {
    const early = await Promise.race([response, late]);
    if (early && !early.ok) {
      const body = await Promise.race([early.text(), late]);
      abort.abort();
      await releaseSlot();
      if (plan) {
        const { code, final } = describePlanFailure(new ProviderStatusError(early.status, parsed(body)));
        console.warn("[model-relay] plan call refused", { ...ids, code, final });
        return final || plan.lastTry
          ? new Response(failureBody(code), { headers: { "content-type": "application/json" } })
          : Response.json({ error: { message: code } }, { status: early.status >= 400 ? early.status : 502 });
      }
      const headers = new Headers();
      for (const name of ["content-type", "retry-after"]) {
        const value = early.headers.get(name);
        if (value) headers.set(name, value);
      }
      // A redirect is not followed, and means nothing to the caller.
      return new Response(body ?? "", { status: early.status >= 400 ? early.status : 502, headers });
    }
  } catch {
    abort.abort();
    await releaseSlot();
    console.warn("[model-relay] could not reach the provider", ids);
    if (plan?.lastTry) return new Response(failureBody("connection"), { headers: { "content-type": "application/json" } });
    return Response.json({ error: { message: "The provider could not be reached" } }, { status: 502 });
  } finally {
    clearTimeout(timer);
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      void relayReply(ctx, {
        response, abort, ids, plan, format: claim.provider === CHATGPT_PROVIDER ? "openai-responses" : claim.format, slotId: slot.slotId, releaseSlot, controller,
      });
    },
    // The caller is gone, and nothing can pick this reply up again.
    cancel: () => closeRequest(abort),
  });
  return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
});

const parsed = (body: string | undefined): unknown => {
  try {
    return JSON.parse(body ?? "");
  } catch {
    return null;
  }
};

/** Convex's runtime throws outside any catch when a request is aborted twice, which ends the action. */
const closeRequest = (abort: AbortController) => {
  if (!abort.signal.aborted) abort.abort();
};

/** Reads the provider's stream to its end while keeping the caller, the live text and the slot going. */
async function relayReply(
  ctx: ActionCtx,
  { response, abort, format, ids, plan, slotId, releaseSlot, controller }: {
    response: Promise<Response>;
    abort: AbortController;
    format: StreamFormat;
    ids: CallIds;
    plan: PlanClaim | null;
    slotId: Id<"relaySlots">;
    releaseSlot: () => Promise<null>;
    controller: ReadableStreamDefaultController<Uint8Array>;
  },
) {
  const encoder = new TextEncoder();
  const send = (text: string) => {
    try {
      controller.enqueue(encoder.encode(text));
    } catch {
      // Closed when the caller left.
    }
  };
  const stop = () => closeRequest(abort);
  let heardAt = Date.now();
  let beatAt = heardAt;
  const renew = async () => {
    const verdicts = [await ctx.runMutation(internal.modelRelay.renew, { slotId, ...ids })];
    const now = Date.now();
    // A provider that went quiet is left to the lost-run sweep.
    if (ids.turn !== undefined && now - beatAt >= HEARTBEAT_MS && now - heardAt < RENEW_MS) {
      beatAt = now;
      verdicts.push(await ctx.runMutation(internal.liveText.heartbeat, ids));
    }
    if (verdicts.includes("stop")) stop();
  };
  const timers = [
    setInterval(() => send("\n"), KEEP_ALIVE_MS),
    // A failed renewal is made up for by the next.
    setInterval(() => void renew().catch(() => {}), RENEW_MS),
  ];
  const liveText = ids.turn === undefined
    ? null
    : createLiveTextWriter((part) => ctx.runMutation(internal.liveText.write, { ...ids, ...part }), stop);
  let body = "";
  try {
    send("\n");
    const { ok, status, body: events } = await response;
    if (!ok || !events) throw new ProviderStatusError(status, plan && parsed(await new Response(events).text().catch(() => "")));
    const assembler = createStreamAssembler(format);
    const reader = events.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      // Comments and pings keep coming from a provider whose model hangs. A model that only thinks
      // for long is as safe as in a direct call: its run counts as lost after `LOST_RUN_MS`.
      if (assembler.push(part.value)) heardAt = Date.now();
      liveText?.push(assembler.text());
    }
    body = assembler.finish();
    if (!assembler.hasUsage()) console.warn("[model-relay] reply without usage", ids);
    await liveText?.finish(assembler.text());
  } catch (error) {
    // Stopped, or the caller left: nobody waits for this reply.
    if (!abort.signal.aborted) {
      const { code, final } = plan ? describePlanFailure(error) : describeFailure(error);
      console.warn("[model-relay] reply failed", { ...ids, code, final });
      if (final || plan?.lastTry) body = failureBody(code);
    }
  } finally {
    for (const timer of timers) clearInterval(timer);
    await liveText?.close();
    stop();
    // Convex ends the action when the body ends, so nothing may be left to do after it.
    await releaseSlot();
    send(body);
    try {
      controller.close();
    } catch {
      // The same.
    }
  }
}
