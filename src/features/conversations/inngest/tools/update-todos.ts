import { z } from "zod";
import { createTool } from "@inngest/agent-kit";

import { convex } from "@/lib/convex-client";

import { api } from "../../../../../convex/_generated/api";
import { Id } from "../../../../../convex/_generated/dataModel";
import { MAX_TODOS, MAX_TODO_TITLE, TODO_TOOL } from "../../run-todos";

const status = z.enum(["pending", "in_progress", "done"]);
const limitsSchema = z.object({
  items: z
    .array(z.object({ title: z.string().trim().min(1).max(MAX_TODO_TITLE), status }))
    .max(MAX_TODOS)
    .refine((items) => items.filter((item) => item.status === "in_progress").length <= 1, "Only one item can be in_progress"),
});

/** Added to the system prompt of the runs that have the tool. */
export const TODO_PROMPT = `

For a request that takes several steps, call ${TODO_TOOL} with the list of what you will do before the first file write, and again as items finish. Send it in the same turn as your next real tool call, never on its own, and mark the last items done with your build check. Do not use it for a small edit or a question.`;

export const createUpdateTodosTool = ({ internalKey, messageId }: { internalKey: string; messageId: Id<"messages"> }) =>
  createTool({
    name: TODO_TOOL,
    description:
      `Show the user a checklist of your tasks. Each call replaces the whole list: at most ${MAX_TODOS} items, ` +
      `titles of at most ${MAX_TODO_TITLE} characters in the user's words, at most one in_progress.`,
    // The limits are checked in the handler, so breaking one is an answer to the model, not a failed step.
    parameters: z.object({ items: z.array(z.object({ title: z.string(), status })) }),
    handler: async (params, { step: toolStep }) => {
      const parsed = limitsSchema.safeParse(params);
      if (!parsed.success) return `Error: ${parsed.error.issues[0].message}. The list was not changed.`;
      return await toolStep?.run("update-todos", async () => {
        try {
          await convex.mutation(api.system.setRunTodos, { internalKey, messageId, todos: parsed.data.items });
          return "The list is shown.";
        } catch (error) {
          console.error("[todos] could not save the list", error);
          return "Error: The list could not be saved. Go on without it.";
        }
      });
    },
  });
