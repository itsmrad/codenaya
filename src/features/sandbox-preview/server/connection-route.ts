import { z } from "zod";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { errorLabel, getAppError } from "@/lib/convex-error";
import { checkRateLimit, type RateLimitConfig } from "@/lib/rate-limit";
import { isJson, isSameOrigin } from "@/lib/request-guards";

import { areUserAccountsEnabled } from "./provider/config";
import { failureCode } from "./template-build";

/** What the /api/sandbox-connections routes share: their checks, and what they say when something fails. */

/** For one free request that tests a key. */
export const KEY_TEST_TIMEOUT_MS = 15_000;

/** Every failure the browser can see. Fixed text: what E2B or Convex says can quote a key. */
const FAILURES = {
  cross_origin: [403, "Cross-site request refused"],
  unsupported_media_type: [415, "Send JSON"],
  not_enabled: [403, "Connecting your own sandbox account isn't available"],
  too_many_requests: [429, "Too many requests. Try again later"],
  invalid_request: [400, "Enter an E2B API key, and a name of at most 80 characters if you want one"],
  not_found: [404, "Sandbox connection not found"],
  limit_exceeded: [409, "You can't connect more sandbox accounts. Remove one first"],
  removals_pending: [409, "Accounts you removed are still being cleaned up, which can take over an hour. Try again later"],
  conflict: [409, "This connection was changed meanwhile. Try again"],
  not_stopped: [409, "We couldn't stop everything started with the old key, so we kept it. Add the new key as a new connection"],
  key_rejected: [400, "E2B rejected this API key. It may be wrong or revoked"],
  account_blocked: [400, "Your E2B account is blocked. Check its billing and limits"],
  // E2B's limit. 429 is for ours.
  rate_limited: [502, "Your E2B account is at its limit. Try again later"],
  provider_unreachable: [502, "E2B didn't respond. Try again"],
  cannot_open: [500, "We couldn't open this E2B account. The problem is on our side"],
  not_started: [503, "We couldn't start the build. Try again"],
  internal: [500, "Something went wrong. Try again"],
} as const satisfies Record<string, readonly [status: number, error: string]>;
type RouteFailureCode = keyof typeof FAILURES;

/** Thrown by a route to answer with one of `FAILURES`. */
export class RouteFailure extends Error {
  name = "RouteFailure";
  constructor(readonly code: RouteFailureCode) {
    super(code);
  }
}

const APP_ERRORS: Record<string, RouteFailureCode> = { NOT_FOUND: "not_found", CONFLICT: "conflict", LIMIT_EXCEEDED: "limit_exceeded" };

const codeOf = (error: unknown): RouteFailureCode => {
  if (error instanceof RouteFailure) return error.code;
  const refusal = getAppError(error);
  if (refusal?.reason === "removals_pending") return "removals_pending";
  const code = APP_ERRORS[refusal?.code ?? ""] ?? failureCode(error);
  return code in FAILURES ? (code as RouteFailureCode) : "internal";
};

const answer = (body: object, init?: ResponseInit) =>
  Response.json(body, { ...init, headers: { ...init?.headers, "Cache-Control": "no-store" } });

const failed = (code: RouteFailureCode, headers?: HeadersInit) => {
  const [status, error] = FAILURES[code];
  return answer({ ok: false, code, error }, { status, headers });
};

/** An E2B key: fetch quotes a header it can't send in its error, so only what a header can carry. */
const apiKey = z.string().trim().max(1000).regex(/^[\x21-\x7e]+$/);
export const newKeyBody = z.object({ apiKey });
export const connectBody = z.object({ provider: z.literal("e2b"), apiKey, label: z.string().trim().max(80).optional() });

/** The JSON body; what is wrong with it stays unsaid, since that could quote it. */
export async function readBody<S extends z.ZodType>(request: Request, schema: S): Promise<z.output<S>> {
  if (!isJson(request)) throw new RouteFailure("unsupported_media_type");
  const { success, data } = schema.safeParse(await request.json().catch(() => null));
  if (!success) throw new RouteFailure("invalid_request");
  return data;
}

/**
 * Runs `work` for the signed-in user and answers with what it returns. All it throws is logged as a
 * name and a code only: Convex's errors can hold our internal key, and E2B's the user's.
 */
export async function connectionRoute(
  request: Request,
  { limit, isCleanup = false }: { limit: RateLimitConfig; /** Works while users' accounts are off. */ isCleanup?: boolean },
  work: (caller: { userId: string; internalKey: string }) => Promise<object>,
): Promise<Response> {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;
  if (!isSameOrigin(request)) return failed("cross_origin");
  if (!isCleanup && !areUserAccountsEnabled()) return failed("not_enabled");
  const { allowed, retryAfterSeconds } = checkRateLimit(userId, limit);
  if (!allowed) return failed("too_many_requests", { "Retry-After": String(retryAfterSeconds) });

  try {
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) {
      console.error("[sandbox-connections] CODENAYA_CONVEX_INTERNAL_KEY is not set");
      throw new RouteFailure("internal");
    }
    return answer({ ok: true, ...(await work({ userId, internalKey })) });
  } catch (error) {
    const code = codeOf(error);
    console.warn("[sandbox-connections] request failed", limit.scope, code, errorLabel(error));
    return failed(code);
  }
}
