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

const isDelivery = (value: unknown): value is Delivery => DELIVERIES.includes(value as Delivery);
const useUsualDelivery = createStoredChoice<Delivery>("codenaya:delivery", isDelivery, "after");
/** A swarm's main agent answers while its helpers work (ADR 0027), so there it goes straight to it. */
const useSwarmDelivery = createStoredChoice<Delivery>("codenaya:delivery-swarm", isDelivery, "steer");

/** What Enter does during a run, remembered in this browser, apart for a swarm. */
export const useDelivery = (swarm: boolean) => {
  const usual = useUsualDelivery();
  const inSwarm = useSwarmDelivery();
  return swarm ? inSwarm : usual;
};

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
