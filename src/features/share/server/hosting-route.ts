import type { z } from "zod";

import { requireUserId } from "@/features/auth/server/require-user-id";
import { errorLabel, getAppError } from "@/lib/convex-error";
import { parseJsonBody } from "@/lib/parse-json-body";
import { checkRateLimit, rateLimitedResponse, type RateLimitConfig } from "@/lib/rate-limit";
import { isSameOrigin } from "@/lib/request-guards";

import { HOSTING_FAILURES, type HostingFailureCode } from "../hosting-failures";
import type { ShareFinding } from "../share-findings";
import { HostError } from "./vercel";

/** Thrown to answer with one of `HOSTING_FAILURES`. */
export class HostingFailure extends Error {
  name = "HostingFailure";
  constructor(readonly code: HostingFailureCode) {
    super(code);
  }
}

/** The owner has to look at the security check first: locations and rules only, never a matched value. */
export class ReviewNeeded extends Error {
  name = "ReviewNeeded";
  constructor(readonly code: "secrets_found" | "scan_too_large", readonly findings: ShareFinding[]) {
    super(code);
  }
}

export const failureCodeOf = (error: unknown): HostingFailureCode => {
  if (error instanceof HostingFailure) return error.code;
  if (error instanceof HostError) return error.code === "gone" ? "site_gone" : error.code;
  return getAppError(error)?.code === "NOT_FOUND" ? "not_found" : "internal";
};

const failed = (code: HostingFailureCode) => {
  const [status, error] = HOSTING_FAILURES[code];
  return Response.json({ error, code }, { status });
};

/** The checks the /api/hosting routes share, then `work`. What it throws is logged as a name and a code only. */
export async function hostingRoute<S extends z.ZodType>(
  request: Request,
  { limit, schema }: { limit: RateLimitConfig; schema: S },
  work: (caller: { userId: string; internalKey: string }, data: z.output<S>) => Promise<object>,
): Promise<Response> {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;
  if (!isSameOrigin(request)) return failed("cross_origin");
  const rateLimit = checkRateLimit(userId, limit);
  if (!rateLimit.allowed) return rateLimitedResponse(rateLimit);
  const { data, invalid } = await parseJsonBody(request, schema);
  if (invalid) return failed("invalid_request");

  try {
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) throw new Error("CODENAYA_CONVEX_INTERNAL_KEY is not set");
    return Response.json(await work({ userId, internalKey }, data));
  } catch (error) {
    if (error instanceof ReviewNeeded) {
      return Response.json(
        { error: "Review the security check before publishing", code: error.code, findings: error.findings },
        { status: 409 },
      );
    }
    const code = failureCodeOf(error);
    console.warn("[hosting] request failed", limit.scope, code, errorLabel(error));
    return failed(code);
  }
}
