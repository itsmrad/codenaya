import { createAgent } from "@inngest/agent-kit";
import { NonRetriableError } from "inngest";

import { AccessUnconfirmedError, InferenceGateMiddleware, createInferenceGate } from "@/features/ai-providers/server/inference-gate";
import { isPlatformKeyRefusal } from "@/features/ai-providers/server/platform-model";
import { resolveRunModel } from "@/features/ai-providers/server/resolve-run-model";
import { costUsd, usageOfResponse } from "@/features/billing/credits";
import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { AgentModelChoice } from "../agent-models";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { TITLE_GENERATOR_SYSTEM_PROMPT } from "./constants";

export const TITLE_EVENT = "conversation/title.requested";

export interface TitleEvent {
  /** The reply being written, which the title is charged with. */
  messageId: Id<"messages">;
  conversationId: Id<"conversations">;
  projectId: Id<"projects">;
  /** The admitted run's choice. */
  model: AgentModelChoice;
  request: string;
}

/**
 * Asks for the title of an admitted run's new chat. It never throws: without a title the chat keeps
 * the default, and the next message asks again. The event's id makes a second send do nothing.
 */
export const requestTitle = async (data: TitleEvent) => {
  try {
    await inngest.send({ id: `title-${data.messageId}`, name: TITLE_EVENT, data });
  } catch (error) {
    console.error("[generate-title] could not ask for a title", error);
  }
};

/**
 * Names a new chat after its first request. A function of its own: inside the run, Inngest holds
 * back the coding agent's next step until the title is done. A Stop does not cancel it, so a call
 * that was made is charged.
 */
export const generateTitle = inngest.createFunction(
  { id: "generate-title", middleware: [InferenceGateMiddleware], triggers: [{ event: TITLE_EVENT }] },
  async ({ event, step, attempt, maxAttempts = Infinity }) => {
    const { messageId, conversationId, projectId, model, request } = event.data as TitleEvent;
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not configured");

    const untitled = await step.run("check-untitled", async () =>
      (await convex.query(api.system.getConversationById, { internalKey, conversationId }))?.title === DEFAULT_CONVERSATION_TITLE);
    if (!untitled) return;

    // In the body, never in a step: it holds the user's decrypted key. Outside the `try`, so a failed read is retried.
    const runModel = await resolveRunModel({ internalKey, projectId, choice: model });
    try {
      const { source, title: pricing } = runModel.metering;
      const gate = createInferenceGate({ internalKey, projectId, messageId, source, part: "title", lastTry: attempt + 1 >= maxAttempts });
      const titleAgent = createAgent({ name: "title-generator", system: TITLE_GENERATOR_SYSTEM_PROMPT, model: runModel.title(0) });
      const { output, raw } = await gate.run(() => titleAgent.run(request, { step }));

      await step.run("record-title-usage", async () => {
        const tokens = usageOfResponse(raw);
        await convex.mutation(api.credits.recordRunUsage, {
          internalKey, messageId, source, part: "title", ...tokens, costUsd: pricing ? costUsd(pricing, tokens) : 0,
        });
      });

      const textMessage = output.find((m) => m.type === "text" && m.role === "assistant");
      if (textMessage?.type !== "text") return;
      const title = (typeof textMessage.content === "string"
        ? textMessage.content
        : textMessage.content.map((c) => c.text).join("")).trim();
      if (title) {
        await step.run("update-conversation-title", async () => {
          await convex.mutation(api.system.updateConversationTitle, { internalKey, conversationId, title });
        });
      }
    } catch (error) {
      // Nothing was sent: Inngest tries again.
      if (error instanceof AccessUnconfirmedError) throw error;
      // A rejected key is the coding agent's to report. The platform's is only logged.
      if (!runModel.key && isPlatformKeyRefusal(error)) return;
      console.error("[generate-title] title generation failed", error);
    }
  },
);
