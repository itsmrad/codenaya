import { startQueued } from "@/features/conversations/server/start-queued";
import { dispatchCancelMessage } from "@/lib/message-processor";

import type { Id } from "../../../../convex/_generated/dataModel";

/**
 * Tells Inngest to cancel the runs a stop in Convex just ended, then starts the
 * messages that waited for them. Convex has already closed the runs, so one
 * whose event is lost ends at its next model call.
 */
export async function cancelStoppedRuns(
  internalKey: string,
  stopped: { messageId?: Id<"messages">; projectId: Id<"projects"> }[],
) {
  await Promise.all(stopped.flatMap(({ messageId }) => (messageId ? [dispatchCancelMessage({ messageId })] : [])));
  const projectIds = [...new Set(stopped.map(({ projectId }) => projectId))];
  await Promise.all(projectIds.map((projectId) => startAfterStop({ internalKey, projectId })));
}

/**
 * Starts the project's waiting message after a stop (ADR 0020): the stopped run
 * can't. Nothing after a Stop of a person's own run, which pauses the queue.
 * Never throws: the stop worked, and a message nobody starts pauses with a reason.
 */
export async function startAfterStop(args: { internalKey: string; projectId: Id<"projects"> }) {
  try {
    await startQueued(args);
  } catch (error) {
    console.error("[queue] the message waiting for a stopped run failed to start", { projectId: args.projectId }, error);
  }
}
