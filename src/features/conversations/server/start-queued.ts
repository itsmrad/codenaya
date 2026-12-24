import type { GetStepTools } from "inngest";

import type { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";
import { AGENT_MESSAGE_RATE_LIMIT, checkRateLimit } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { QUEUE_CHANGED_CODE, sendMessage } from "./send-message";

interface QueueArgs {
  internalKey: string;
  projectId: Id<"projects">;
}

/** Reads again this often when the message is edited between its read and its start. */
const MAX_READS = 3;

const RATE_LIMITED = "You've started a lot of runs in a short time. Wait a minute, then send it.";

/**
 * Starts the project's first waiting message like a normal send (ADR 0020), or
 * the one its owner picked. A refusal pauses the queue, or only the picked one,
 * with its reason. Null when there is nothing to start.
 */
export async function startQueued({ queuedId, ...args }: QueueArgs & { queuedId?: Id<"queuedMessages"> }) {
  for (let read = 1; ; read += 1) {
    const next = await convex.query(api.messageQueue.next, { ...args, ...(queuedId ? { queuedId } : {}) });
    if (!next) return null;
    const { _id, version, ownerId, conversationId, content, images, elements, mode, model, source } = next;
    // A send its owner asked for was counted by its route.
    if (!queuedId && !checkRateLimit(ownerId, AGENT_MESSAGE_RATE_LIMIT).allowed) {
      await convex.mutation(api.messageQueue.pause, { ...args, reason: RATE_LIMITED });
      return null;
    }
    const response = await sendMessage({
      internalKey: args.internalKey, userId: ownerId, conversationId, message: content, images, elements, mode, model, source,
      queued: { id: _id, version, asked: queuedId !== undefined },
    });
    if (response.ok) return response;
    const { code, error } = (await response.clone().json()) as { code?: string; error: string };
    if (code === QUEUE_CHANGED_CODE && read < MAX_READS) continue;
    // A failed dispatch has started the message and ended it as an error, which paused the rest.
    if (code !== "dispatch_failed") {
      await convex.mutation(api.messageQueue.pause, { ...args, ...(queuedId ? { queuedId } : {}), reason: error });
    }
    return response;
  }
}

/**
 * The next message after a completed run or import. A repeated step starts nothing twice:
 * the row goes in the transaction that starts it, and a project has one run.
 * shortcut: a process that dies between that and the dispatch leaves the reply
 * to the lost-run sweep, as any send does; send the event again if that is seen.
 */
export async function startNextQueued({ step, ...args }: QueueArgs & { step: GetStepTools<typeof inngest> }) {
  try {
    await step.run("start-next-queued", async () => {
      const response = await startQueued(args);
      return response && { status: response.status };
    });
  } catch (error) {
    // Out of retries. If this fails too, `pauseUnstarted` pauses the queue.
    console.error("[queue] the next message failed to start", { projectId: args.projectId }, error);
    await step.run("queued-not-started", () =>
      convex.mutation(api.messageQueue.pause, { ...args, reason: "The next message couldn't be started." }));
  }
}
