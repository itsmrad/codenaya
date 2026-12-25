import { createTool } from "@inngest/agent-kit";
import { z } from "zod";

import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { MAX_LEAD_CHATS, MAX_LEAD_TITLE } from "../../lead-chat";

/** What a lead chat's run gets beside the read-only tools. */
export const LEAD_TOOLS: ReadonlySet<string> = new Set(["startChats", "readChats"]);

/** Added after the read-only note, which it narrows down. */
export const LEAD_PROMPT = `

## Lead chat
You lead this project's work: you plan it and start other chats, which do it. You write nothing yourself.
- Call startChats only when the user asked for the work to begin. If they only want a plan, reply with the plan and ask whether to start.
- One chat for each part that stands on its own. They run one after another, in the order you give, never at the same time, and each sees the files the earlier ones left.
- A chat sees nothing of this one. Its task must say all it needs: what to build, which files or pages it is about, and what must stay as it is.
- Every chat costs the user credits. They set how many you may start and the credits these may use together. Prefer few.
- When the user asks how it is going, call readChats and answer from what it says. Never guess that a chat is done.
- After starting chats, finish your reply. They begin once your run has ended, and you are not told when they are done.`;

const parameters = z.object({
  chats: z.array(z.object({
    title: z.string().describe(`A short name, at most ${MAX_LEAD_TITLE} characters`),
    task: z.string().describe("Everything the chat's agent needs to do this part"),
  })).min(1).max(MAX_LEAD_CHATS),
});

export const createLeadTools = ({ internalKey, messageId }: { internalKey: string; messageId: Id<"messages"> }) => [
  createTool({
    name: "startChats",
    description: "Starts a chat for each part of the work. They wait until your run has ended, then run one after another. Only when the user asked to begin.",
    parameters,
    handler: async (params, { step }) => {
      // The model's raw input: Convex would refuse it with an error that names every argument, the internal key too.
      const parsed = parameters.safeParse(params);
      if (!parsed.success) {
        const [{ path, message }] = parsed.error.issues;
        return `Error: ${path.join(".")}: ${message}`;
      }
      if (!step) throw new Error("startChats runs only inside an Inngest function");
      return await step.run("start-chats", async () => {
        const lines: string[] = [];
        // In order: each goes behind the one before it.
        for (const { title, task } of parsed.data.chats) {
          const chat = await convex.mutation(api.leadChats.startChat, { internalKey, messageId, title, task });
          lines.push("refused" in chat ? `Error: "${title}" was not started. ${chat.refused}` : `"${title}" waits for its turn. You may start ${chat.left} more.`);
        }
        return lines.join("\n");
      });
    },
  }),
  createTool({
    name: "readChats",
    description: "How each chat you started is doing, with the start of its latest reply, how many more you may start, and the credits left for them.",
    parameters: z.object({}),
    handler: async (_, { step }) => {
      if (!step) throw new Error("readChats runs only inside an Inngest function");
      return await step.run("read-chats", async () => {
        const found = await convex.query(api.leadChats.forAgent, { internalKey, messageId });
        return found ? JSON.stringify(found) : "Error: This chat leads no others.";
      });
    },
  }),
];
