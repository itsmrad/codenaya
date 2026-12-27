import { createTool } from "@inngest/agent-kit";
import { z } from "zod";

import { redactSecrets } from "@/features/integrations/server/mcp/redact";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { MAX_HELPER_MESSAGE_CHARS, MAX_MESSAGES_FROM_HELPER, MAX_MESSAGES_TO_HELPER } from "../../../../../convex/swarm";
import { wakeSwarm } from "../../server/swarm-news";

/** What a swarm's main agent and its helpers write to each other while they work (ADR 0028). Nobody waits for an answer. */

const messageText = z.string().trim().min(1).max(MAX_HELPER_MESSAGE_CHARS);
/** It goes into the chat, so a key never does. The cut keeps a longer placeholder within the limit. */
const clean = (text: string) => redactSecrets(text).text.slice(0, MAX_HELPER_MESSAGE_CHARS);

const toMainSchema = z.object({
  message: messageText.describe("One or two plain sentences: the user reads them too"),
  question: z.boolean().describe("true when you need an answer, false when you only tell something"),
});

/** A helper's line to the main agent. Not for a sub-orchestrator's workers: their lead only reads their reports. */
export const createMessageOrchestratorTool = ({ internalKey, messageId, agentTaskId }: {
  internalKey: string; messageId: Id<"messages">; agentTaskId: Id<"agentTasks">;
}) => createTool({
  name: "messageOrchestrator",
  description:
    `Send the orchestrator a short message or question without waiting, at most ${MAX_MESSAGES_FROM_HELPER} per task. Only for what changes the work of others or your own now, ` +
    "such as a shared file or type that is missing or wrong. Everything else belongs in your final report. An answer comes to you before a later turn.",
  parameters: toMainSchema,
  handler: async (input, { step }) => {
    const parsed = toMainSchema.safeParse(input);
    if (!parsed.success) return `Error: ${parsed.error.issues[0].message}`;
    if (!step) throw new Error("messageOrchestrator runs only inside an Inngest function");
    const { message, question } = parsed.data;
    const state = await step.run("message-orchestrator", async () => {
      const sent = await convex.mutation(api.helperMessages.toMain, { internalKey, agentTaskId, text: clean(message), asks: question });
      if (sent === "sent") await wakeSwarm(messageId);
      return sent;
    });
    if (state === "full") return "Error: You have used up your messages. Put the rest in your final report.";
    if (state === "ended") return "Error: Not sent. Put it in your final report.";
    return question
      ? "Sent. Don't wait: go on with what doesn't depend on the answer. Without an answer by then, take the most likely reading and name it in your final report."
      : "Sent. Go on with your task.";
  },
});

const helper = z.string().trim().min(1).describe("The helper's task id from your plan");
const toHelperSchema = z.object({
  helper,
  message: messageText.describe("What to change or the answer, complete in itself: the helper doesn't see this chat"),
});
const stopSchema = z.object({ helper });

const refusal = (id: string, state: "full" | "ended" | "unknown") =>
  state === "unknown" ? `Error: No helper has the id ${JSON.stringify(id)}. Use the id of a task you delegated.`
    : state === "full" ? `Error: ${id} already got ${MAX_MESSAGES_TO_HELPER} messages. Make the change yourself when it has reported.`
      : `Error: ${id} works no more. Its report comes to you, or you have it: make the change yourself.`;

/** The main agent's lines to its helpers. The database knows who still works, so both can be offered all the time. */
export const createHelperTools = ({ internalKey, messageId }: { internalKey: string; messageId: Id<"messages"> }) => [
  createTool({
    name: "messageHelper",
    description:
      `Send a running helper an answer or a correction, at most ${MAX_MESSAGES_TO_HELPER} each. It reads it before its next turn and keeps its task, its files and its rules. ` +
      "Only for what the user asked for or what the helper needs to know now.",
    parameters: toHelperSchema,
    handler: async (input, { step }) => {
      const parsed = toHelperSchema.safeParse(input);
      if (!parsed.success) return `Error: ${parsed.error.issues[0].message}`;
      if (!step) throw new Error("messageHelper runs only inside an Inngest function");
      const { helper: id, message } = parsed.data;
      const state = await step.run("message-helper", () =>
        convex.mutation(api.helperMessages.toHelper, { internalKey, messageId, helper: id, text: clean(message) }));
      return state === "sent" ? `Sent. ${id} reads it before its next turn. If it finishes first, its report says that the message was not read.` : refusal(id, state);
    },
  }),
  createTool({
    name: "stopHelper",
    description: "Stop a running helper, when the user asks for it or its work is no longer needed. Files it already wrote stay. You are told when it has ended.",
    parameters: stopSchema,
    handler: async (input, { step }) => {
      const parsed = stopSchema.safeParse(input);
      if (!parsed.success) return `Error: ${parsed.error.issues[0].message}`;
      if (!step) throw new Error("stopHelper runs only inside an Inngest function");
      const { helper: id } = parsed.data;
      const state = await step.run("stop-helper", () => convex.mutation(api.helperMessages.stopHelper, { internalKey, messageId, helper: id }));
      return state === "stopped" ? `Stopping ${id}. It still finishes the step it is on, so its files are free only when you are told that it has ended.` : refusal(id, state);
    },
  }),
];

export const HELPER_TOOLS: ReadonlySet<string> = new Set(["messageHelper", "stopHelper"]);
