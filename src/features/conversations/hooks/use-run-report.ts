import { useMemo } from "react";
import { useMutation, useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import ky, { isHTTPError } from "ky";

import { SERVER_ROUTE_TIMEOUT_MS } from "@/lib/request-timeouts";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export type RunProblem = NonNullable<FunctionReturnType<typeof api.runReports.get>["problems"]>[number];

/**
 * What a model wrote about a run, live: the tour, or with `kind` the review. A failed query comes back as an
 * Error instead of throwing, so it can't take the chat down.
 */
export const useRunReport = (
  messageId: Id<"messages">,
  kind?: "review",
): FunctionReturnType<typeof api.runReports.get> | undefined | Error => {
  const queries = useMemo(() => ({ report: { query: api.runReports.get, args: { messageId, ...(kind && { kind }) } } }), [messageId, kind]);
  return useQueries(queries).report;
};

/** Marks a problem of a review as sent to the chat, as not important, or as open again. */
export const useSetProblemState = () => useMutation(api.runReports.setProblemState);

/** Asks for the run's tour or review. Resolves to why it couldn't be written, if so. */
export const requestRunReport = async (messageId: Id<"messages">, kind?: "review") => {
  try {
    await ky.post(kind ? "/api/messages/review" : "/api/messages/explain", { json: { messageId }, timeout: SERVER_ROUTE_TIMEOUT_MS, retry: 0 });
    return null;
  } catch (error) {
    const body = isHTTPError(error) ? await error.response.json<{ error?: string }>().catch(() => null) : null;
    return body?.error ?? "Couldn't ask the model. Try again in a moment.";
  }
};
