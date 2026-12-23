import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";

import type { AgentModelChoice } from "@/features/conversations/agent-models";
import type { MessageMode } from "@/features/conversations/plan-mode";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { DISPATCH_FAILED_MESSAGE } from "@/features/conversations/failed-run-reply";

interface ProcessMessageDispatchInput {
  internalKey: string;
  messageId: Id<"messages">;
  conversationId: Id<"conversations">;
  projectId: Id<"projects">;
  /** The project owner, the key of the per-user agent run concurrency (#242). */
  ownerId: string;
  message: string;
  /** Validated model choice; omitted means the platform default. */
  model?: AgentModelChoice;
  /** Plan mode (#120): no write tools. Swarm: an orchestrator with parallel workers. Omitted means build. */
  mode?: MessageMode;
  /** Inngest runs an event id once per 24 hours, so a send that may be a repeat names its own. */
  eventId?: string;
}

interface DispatchResult {
  /** Always Inngest since the Workflow backend was retired (ADR 0005); kept for API clients. */
  backend: "inngest";
  eventId?: string;
}

/** Dispatches a "user sent a message" event to the Inngest agent. */
export async function dispatchProcessMessage(
  input: ProcessMessageDispatchInput,
): Promise<DispatchResult> {
  const event = await inngest.send({
    name: "message/sent",
    ...(input.eventId ? { id: input.eventId } : {}),
    data: {
      messageId: input.messageId,
      conversationId: input.conversationId,
      projectId: input.projectId,
      ownerId: input.ownerId,
      message: input.message,
      model: input.model
        ? { keyId: input.model.keyId, modelId: input.model.modelId }
        : undefined,
      mode: input.mode,
    },
  });

  return { backend: "inngest", eventId: event.ids[0] };
}

export { DISPATCH_FAILED_MESSAGE };

/** API error for a request whose agent run could not be started. */
export const DISPATCH_FAILED_ERROR =
  "The agent service is unavailable. Please try again.";

/**
 * Dispatches like `dispatchProcessMessage`, but if the backend cannot be
 * reached it resolves the assistant placeholder with `DISPATCH_FAILED_MESSAGE`
 * and returns null. Otherwise the placeholder would stay "processing" forever:
 * a spinner across reloads and a composer that only Stop can unlock.
 */
export async function dispatchProcessMessageOrFail(
  input: ProcessMessageDispatchInput,
): Promise<DispatchResult | null> {
  try {
    return await dispatchProcessMessage(input);
  } catch (error) {
    console.error("[message-processor] Failed to dispatch message", error);

    await convex
      .mutation(api.system.updateMessageContent, {
        internalKey: input.internalKey,
        messageId: input.messageId,
        content: DISPATCH_FAILED_MESSAGE,
        outcome: "error",
      })
      .catch((updateError) => {
        console.error(
          "[message-processor] Failed to mark undispatched message failed",
          updateError,
        );
      });

    return null;
  }
}

interface CancelMessageInput {
  internalKey: string;
  messageId: Id<"messages">;
}

/**
 * Marks a processing message cancelled, which stops it for the user. Run file
 * mutations read the status transactionally: once cancelled, even an in-flight
 * tool cannot commit another file write.
 */
export async function markMessageCancelled(opts: CancelMessageInput) {
  await convex.mutation(api.system.updateMessageStatus, {
    internalKey: opts.internalKey,
    messageId: opts.messageId,
    status: "cancelled",
  });
}

/**
 * Asks the backend to cancel a cancelled message's run. It can take long when
 * the backend is slow, so do everything the user waits for first. Never throws.
 */
export async function dispatchCancelMessage(opts: Pick<CancelMessageInput, "messageId">) {
  try {
    // The Inngest client retries this itself (5 attempts with backoff).
    await inngest.send({
      name: "message/cancel",
      data: { messageId: opts.messageId },
    });
  } catch (error) {
    // The message stays cancelled; the error log reaches Sentry.
    console.error(
      "[message-processor] Failed to dispatch cancel",
      { messageId: opts.messageId },
      error,
    );
  }
}

/** Stops a processing message: its status first, then its run. */
export async function cancelProcessingMessage(opts: CancelMessageInput) {
  await markMessageCancelled(opts);
  await dispatchCancelMessage(opts);
}
