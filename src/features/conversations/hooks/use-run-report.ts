import { useMemo } from "react";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import ky, { isHTTPError } from "ky";

import { SERVER_ROUTE_TIMEOUT_MS } from "@/lib/request-timeouts";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/**
 * What a model wrote about a run, live. A failed query comes back as an
 * Error instead of throwing, so it can't take the chat down.
 */
export const useRunReport = (
  messageId: Id<"messages">,
): FunctionReturnType<typeof api.runReports.get> | undefined | Error => {
  const queries = useMemo(() => ({ report: { query: api.runReports.get, args: { messageId } } }), [messageId]);
  return useQueries(queries).report;
};

/** Asks for the run's tour. Resolves to why it couldn't be written, if so. */
export const requestRunTour = async (messageId: Id<"messages">) => {
  try {
    await ky.post("/api/messages/explain", { json: { messageId }, timeout: SERVER_ROUTE_TIMEOUT_MS, retry: 0 });
    return null;
  } catch (error) {
    const body = isHTTPError(error) ? await error.response.json<{ error?: string }>().catch(() => null) : null;
    return body?.error ?? "Couldn't explain this run. Try again in a moment.";
  }
};
