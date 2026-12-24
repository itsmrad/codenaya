import { NextResponse } from "next/server";

import { convex } from "@/lib/convex-client";
import {
  DISPATCH_FAILED_ERROR,
  dispatchProcessMessageOrFail,
  markMessageCancelled,
} from "@/lib/message-processor";
import { classifyRun } from "@/features/ai-providers/auto-route";
import {
  type ModelChoiceInput,
  isAutoChoice,
  requireModelChoice,
  takePromoRun,
} from "@/features/ai-providers/server/resolve-run-model";
import { stopBotRunsForUserMessage } from "@/features/bots/server/stop-bot-runs";
import { detectCredential } from "@/features/integrations/credential-guard";
import { resolveProjectEnv, secretValuesFrom } from "@/features/integrations/server/env/resolve-env";
import { STREAM_REDACTION_PLACEHOLDER, redact } from "@/features/integrations/server/env/stream-redactor";
import { requireOwnedConversation } from "@/features/projects/server/require-owned-project";
import { FIX_PROMPT_START } from "@/features/sandbox-preview/utils/app-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ANSWERING_CODE, ANSWERING_ERROR, type Delivery, QUEUE_FULL_ERROR } from "../message-queue";
import { type MessageMode, PLAN_MODE } from "../plan-mode";
import type { SelectedElement } from "../selected-elements";
import { swarmOffResponse } from "./swarm-off";

/** The waiting message a send starts, as it was read; `asked`: its owner pressed "Send now" (ADR 0020). */
export interface QueuedClaim {
  id: Id<"queuedMessages">;
  version: number;
  asked: boolean;
}

/** `code` of the 409 for a waiting message that was edited, paused, removed or started meanwhile. */
export const QUEUE_CHANGED_CODE = "queue_changed";

/**
 * A preview fix prompt carries the dev server's error overlay, rendered in a
 * sandbox that holds the project's values, so it is redacted before it is stored
 * or reaches the agent. Its terminal lines are already redacted: the text between
 * their placeholders is matched, so a short value cannot match inside one. A
 * project whose values cannot be opened gets the notice instead.
 */
const redactFixPrompt = async (message: string, internalKey: string, projectId: Id<"projects">) => {
  const values = await convex
    .query(api.system.getEnvVarsForSandbox, { internalKey, projectId })
    .then((records) => resolveProjectEnv(records))
    .then(secretValuesFrom, (error) => {
      console.error("[messages] could not open the project's secrets to redact a fix", error);
      return null;
    });
  if (values === null) return redact(message, null);
  return message.split(STREAM_REDACTION_PLACEHOLDER).map((part) => redact(part, values)).join(STREAM_REDACTION_PLACEHOLDER);
};

/**
 * Sends a person's message: POST /api/messages, and a waiting message's turn
 * (ADR 0020). Every check runs each time, so a message that waited is judged by
 * what holds when it starts. While a person's run is going in the project the
 * message waits for its end, or is answered beside it; nothing here ever cancels that run.
 *
 * `userId` is the signed-in user or the project's owner, never from a body.
 */
export async function sendMessage({ internalKey, userId, queued, ...input }: {
  internalKey: string;
  userId: string;
  conversationId: string;
  message: string;
  model?: ModelChoiceInput;
  images?: string[];
  elements?: SelectedElement[];
  mode?: MessageMode;
  source?: "fix";
  /** During this chat's run: goes into its work, is answered beside it, or waits for its end (the default). */
  delivery?: Delivery;
  queued?: QueuedClaim;
}): Promise<NextResponse> {
  const { conversationId, message, model, images, elements, source, delivery } = input;
  // What is asked beside a run only reads (ADR 0021), also when that run has just ended.
  const mode = delivery === "aside" ? PLAN_MODE : input.mode;

  if (detectCredential(message).detected) {
    return NextResponse.json(
      {
        error:
          "Credentials cannot be sent in chat. Use the secure Integrations flow.",
        code: "credential_detected",
      },
      { status: 422 },
    );
  }

  const swarmOff = await swarmOffResponse(mode);
  if (swarmOff) {
    return swarmOff;
  }

  // Auto (#322) routes by task, which needs one more read: alongside the
  // ownership check. A failed read (or a malformed id, which fails that check)
  // is a build.
  const autoTask = async () =>
    isAutoChoice(model)
      ? classifyRun({
          planMode: mode === PLAN_MODE,
          hasImages: Boolean(images?.length),
          source,
          firstBuild: await convex
            .query(api.projects.conversationNeedsFirstBuildForServer, {
              internalKey,
              conversationId: conversationId as Id<"conversations">,
            })
            .catch(() => true),
          message,
        })
      : undefined;

  // Independent reads, in parallel: each Convex round-trip delays the send.
  const [{ runModel, promoKind, rejected }, { found: conversation, notFound }] =
    await Promise.all([
      autoTask().then((task) =>
        requireModelChoice({
          internalKey,
          userId,
          model,
          withImages: Boolean(images?.length),
          mode,
          task,
        }),
      ),
      requireOwnedConversation({
        internalKey,
        userId,
        conversationId,
      }),
    ]);

  if (rejected) {
    return rejected;
  }

  if (notFound) {
    return notFound;
  }

  if (conversation.botId) {
    return NextResponse.json(
      {
        error: "This is a bot's conversation, so you can't reply in it. Start a new chat instead.",
        code: "bot_conversation",
      },
      { status: 409 },
    );
  }

  const projectId = conversation.projectId;
  const content = message.includes(FIX_PROMPT_START)
    ? await redactFixPrompt(message, internalKey, projectId)
    : message;

  const send = (started?: { runModel: NonNullable<typeof runModel> }) =>
    convex.mutation(api.messageQueue.send, {
      internalKey,
      ownerId: userId,
      conversationId: conversation._id,
      content,
      ...(images?.length ? { images: images as Id<"_storage">[] } : {}),
      ...(elements?.length ? { elements } : {}),
      ...(mode ? { mode } : {}),
      ...(model ? { model: typeof model === "string" ? { modelId: model } : model } : {}),
      ...(source ? { source } : {}),
      ...(delivery === "steer" ? { steer: true } : {}),
      ...(delivery === "aside" ? { aside: true } : {}),
      ...(queued ? { queued } : {}),
      ...started,
    });

  // Before anything is taken or stopped for a run: this message may only have to wait.
  const waits = notStarted(await send());
  if (waits) {
    return waits;
  }

  // After the ownership check and before anything changes (ADR 0009).
  const { promoRun, rejected: promoRejected } = await takePromoRun({
    internalKey,
    userId,
    promoKind,
  });

  if (promoRejected) {
    return promoRejected;
  }

  // A send that fails before its agent run starts gives its promo run back.
  try {
    await stopBotRunsForUserMessage({ internalKey, projectId });

    const sent = await send({ runModel });
    if (sent.state !== "started") {
      // Another tab's message got there first.
      await promoRun.refund();
      return notStarted(sent) ?? queueChanged();
    }
    const { messageId } = sent;

    // Again: a bot may have started since the first stop. From here on none can, because the
    // project has a processing message. If this fails, the send must not run beside that bot.
    await stopBotRunsForUserMessage({ internalKey, projectId }).catch(async (error: unknown) => {
      await markMessageCancelled({ internalKey, messageId });
      throw error;
    });

    const dispatch = await dispatchProcessMessageOrFail({
      internalKey,
      messageId,
      conversationId: conversation._id,
      projectId,
      ownerId: userId,
      message: content,
      model: runModel,
      mode,
    });

    if (!dispatch) {
      // The user retries from the chat; that send takes its own run.
      await promoRun.refund();
      return NextResponse.json(
        {
          error: DISPATCH_FAILED_ERROR,
          code: "dispatch_failed",
          messageId,
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      success: true,
      backend: dispatch.backend,
      eventId: dispatch.eventId,
      messageId,
    });
  } catch (error) {
    await promoRun.refund();
    throw error;
  }
}

const queueChanged = () =>
  NextResponse.json({ error: "This message is no longer waiting.", code: QUEUE_CHANGED_CODE }, { status: 409 });

/** The answer to a send that starts no run, or undefined for one that may. */
const notStarted = (sent: (typeof api.messageQueue.send)["_returnType"]) => {
  switch (sent.state) {
    case "queued":
      return NextResponse.json({ success: true, queued: true, queuedId: sent.queuedId });
    case "full":
      return NextResponse.json({ error: QUEUE_FULL_ERROR, code: "queue_full" }, { status: 409 });
    case "answering":
      return NextResponse.json({ error: ANSWERING_ERROR, code: ANSWERING_CODE }, { status: 409 });
    case "gone":
      return queueChanged();
  }
};
