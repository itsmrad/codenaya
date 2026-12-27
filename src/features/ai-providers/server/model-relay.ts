import { AsyncLocalStorage } from "node:async_hooks";
import { Middleware } from "inngest";

import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { PlatformProviderId } from "../platform";
import type { buildAgentKitModel } from "./agentkit-model";
import {
  MAX_REQUEST_BYTES,
  MODEL_RELAY_PATH,
  RELAY_CLAIM_HEADER,
  RELAY_FAILED,
  relayFormat,
  signRelayClaim,
} from "./relay-claim";

/**
 * Sends the main coding agent's model turns through the model relay (`convex/modelRelay.ts`),
 * so the chat can show a reply while it is written (ADR 0019). Every other call, and every turn
 * the relay can't take, stays the direct call to the provider.
 */

/** Tries of a turn that may use the relay: Inngest counts from 0. Later ones call the provider directly. */
export const RELAY_ATTEMPTS = 2;

let warnedUrl = false;

/**
 * Where the relay is, or null when this server isn't told. Convex only serves the route. The URL is
 * never built from a deployment's name: its host also holds the region, and a wrong one is a plain 404.
 */
export function relayUrl(): string | null {
  try {
    const url = new URL(MODEL_RELAY_PATH, process.env.NEXT_PUBLIC_CONVEX_SITE_URL?.trim());
    // The platform key goes there. `.convex.cloud` is the same deployment's API, which has no HTTP routes.
    const usable = url.protocol === "https:" && !url.hostname.endsWith(".convex.cloud");
    if (usable || ["localhost", "127.0.0.1"].includes(url.hostname)) return url.href;
  } catch {
    // Missing or no URL.
  }
  return null;
}

/** Where the main agent's turns are streamed, or null while that is off (`CHAT_STREAMING`). The one place that decides. */
export function chatRelayUrl(): string | null {
  if (process.env.CHAT_STREAMING?.trim() !== "true") return null;
  const url = relayUrl();
  if (!url && !warnedUrl) {
    warnedUrl = true;
    console.warn("[model-relay] CHAT_STREAMING is on, but NEXT_PUBLIC_CONVEX_SITE_URL is not the https URL of a .convex.site host. Replies are not streamed.");
  }
  return url;
}

/** The relay's reply says the turn failed for good. Inngest has stored it as a success, so a retry meets it again. */
export const isRelayFailure = (error: unknown): error is Error =>
  error instanceof Error && error.message.startsWith(RELAY_FAILED);

type AgentKitModel = ReturnType<typeof buildAgentKitModel>;

/** A request Inngest is about to be given. It is serialized only after the middleware below ran. */
interface PendingCall {
  url: URL;
  headers: Record<string, string>;
  format: string;
  body: unknown;
}

/** Picks the way of the inference that the current code is making. */
const activeRoute = new AsyncLocalStorage<() => Promise<void>>();

interface SameOutput extends Middleware.StaticTransform {
  Out: this["In"];
}

/** Must come after `InferenceGateMiddleware`: only an inference the gate allows gets a way. */
export class ModelRelayMiddleware extends Middleware.BaseMiddleware {
  readonly id = "model-relay";
  // Changes no outputs: keeps the client's own step and result types.
  declare stepOutputTransform: SameOutput;
  declare functionOutputTransform: SameOutput;

  async transformStepInput(args: Middleware.TransformStepInputArgs) {
    // A memoized inference was made before: nothing is asked, signed or written for it again.
    if (args.stepInfo.stepType === "ai.infer" && !args.stepInfo.memoized) await activeRoute.getStore()?.();
    return args;
  }
}

/** One run's turns on the platform's key. */
export function createRelayTurns({ relayUrl, internalKey, messageId, provider, attempt, maxAttempts = Infinity }: {
  relayUrl: string;
  internalKey: string;
  messageId: Id<"messages">;
  provider: PlatformProviderId;
  /** Inngest's, for the request being handled. A replayed turn ignores it. */
  attempt: number;
  maxAttempts?: number;
}) {
  let turn = 0;
  let pending: PendingCall | undefined;

  const relayTakes = async ({ format, body }: PendingCall) => {
    // Never the last try: a reply cut there would leave the run without an ending.
    if (attempt >= RELAY_ATTEMPTS || attempt + 1 >= maxAttempts) return false;
    if (format !== relayFormat(provider) || Buffer.byteLength(JSON.stringify(body)) > MAX_REQUEST_BYTES) return false;
    try {
      return await convex.query(api.modelRelay.room, { internalKey, now: Date.now() });
    } catch {
      // The error can quote the arguments, and so the key.
      console.warn("[model-relay] could not ask for room", { messageId, turn, attempt });
      return false;
    }
  };

  const route = async () => {
    const call = pending;
    pending = undefined;
    if (!call) return;
    // First, whichever way this try goes: a Stop must not charge the text of the try before it, whose relay may still write.
    if (attempt > 0) {
      await convex.mutation(api.liveText.clear, { internalKey, messageId, turn, attempt }).catch(() =>
        console.warn("[model-relay] could not clear the last attempt's text", { messageId, turn, attempt }));
    }
    if (await relayTakes(call)) {
      call.headers[RELAY_CLAIM_HEADER] = await signRelayClaim(
        { messageId, turn, attempt, provider, format: relayFormat(provider) }, internalKey);
      call.url.href = relayUrl;
    }
  };

  return {
    /** Call before each turn with the number its steps are recorded under (`endedTurn`). */
    startTurn: (number: number) => {
      turn = number;
    },
    /** The same model, whose calls inside `run` may go through the relay. */
    model: (model: AgentKitModel): AgentKitModel => {
      const onCall = model.onCall as ((adapter: unknown, body: unknown) => void) | undefined;
      return {
        ...model,
        onCall(adapter: { url?: unknown; headers?: Record<string, string>; format: string }, body: unknown) {
          onCall?.(adapter, body);
          // Inngest reads the URL here, before the gate's check. A URL object can still change after it.
          const url = new URL(String(adapter.url));
          adapter.url = url;
          adapter.headers = { ...adapter.headers };
          pending = { url, headers: adapter.headers, format: adapter.format, body };
        },
      } as unknown as AgentKitModel;
    },
    run: <T>(fn: () => Promise<T>) => activeRoute.run(route, fn),
  };
}
