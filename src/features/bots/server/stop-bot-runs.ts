import { convex } from "@/lib/convex-client";
import { dispatchCancelMessage } from "@/lib/message-processor";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/**
 * Tells Inngest to cancel the runs a stop in Convex just ended. Convex has
 * already closed them, so one whose event is lost ends at its next model call.
 */
export async function cancelStoppedRuns(stopped: { messageId?: Id<"messages"> }[]) {
  await Promise.all(stopped.flatMap(({ messageId }) => (messageId ? [dispatchCancelMessage({ messageId })] : [])));
}

/** Stops the project's bot run, if one is going, because its owner sent a message there. */
export async function stopBotRunsForUserMessage(args: { internalKey: string; projectId: Id<"projects"> }) {
  // A read first: nearly every message is sent with no bot running.
  if ((await convex.query(api.botPolicy.listRunning, args)).length === 0) return;
  await cancelStoppedRuns(await convex.mutation(api.botRuns.stopForUserMessage, args));
}
