import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import ky, { isHTTPError } from "ky";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { createStoredChoice } from "@/features/sandbox-preview/hooks/use-stored-choice";

import { DELIVERIES, type Delivery } from "../message-queue";
import { SEND_TIMEOUT_MS } from "../send-failure";

export type QueuedMessage = FunctionReturnType<typeof api.messageQueue.list>[number];

/** What waits in a conversation for the project's run to end, first one first (ADR 0020). */
export const useQueuedMessages = (conversationId: Id<"conversations"> | null) =>
  useQuery(api.messageQueue.list, conversationId ? { conversationId } : "skip");

/** What Enter does during a run, remembered in this browser. */
export const useDelivery = createStoredChoice<Delivery>(
  "codenaya:delivery",
  (value): value is Delivery => DELIVERIES.includes(value as Delivery),
  "after",
);

export const useQueueActions = () => ({
  update: useMutation(api.messageQueue.update),
  move: useMutation(api.messageQueue.move),
  remove: useMutation(api.messageQueue.remove),
  combine: useMutation(api.messageQueue.combine),
});

/** "Send now": starts it, or lets it wait again while a run is going. Resolves to why it couldn't, if so. */
export const sendQueuedNow = async (queuedId: Id<"queuedMessages">) => {
  try {
    await ky.post("/api/messages/queued", { json: { queuedId }, timeout: SEND_TIMEOUT_MS, retry: 0 });
    return null;
  } catch (error) {
    const body = isHTTPError(error) ? await error.response.json<{ error?: string }>().catch(() => null) : null;
    return body?.error ?? "Couldn't send this message. Try again in a moment.";
  }
};
