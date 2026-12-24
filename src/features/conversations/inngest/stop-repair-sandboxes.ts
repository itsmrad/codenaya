import { inngest } from "@/inngest/client";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { cleanupSwarmSandboxes } from "../swarm-sandbox";
import { killRepairSandboxes } from "./build-repair";
import { processMessage } from "./process-message";

/** How Inngest names the message run in its system events: "codenaya-process-message". */
const RUN_FILTER = `event.data.function_id == '${processMessage.id(inngest.id)}'`;

/**
 * Stops the build-repair and swarm sandboxes of a message run that failed or
 * was cancelled (including by a newer message), which skips the run's own kill
 * steps, and deletes its swarm snapshot. A sandbox left behind expires, so
 * those kills never fail; a snapshot doesn't, so reading its id is retried.
 */
export const stopRepairSandboxes = inngest.createFunction(
  {
    id: "stop-repair-sandboxes",
    triggers: [
      { event: "inngest/function.failed", if: RUN_FILTER },
      { event: "inngest/function.cancelled", if: RUN_FILTER },
    ],
  },
  async ({ event, step }) => {
    await step.run("kill-repair-sandboxes", () =>
      killRepairSandboxes(event.data.run_id).catch((error) => {
        console.error("[build-repair] could not stop a finished run's repair sandboxes", error);
      }),
    );
    await step.run("clean-swarm-sandboxes", async () => {
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      // The run's own trigger; the SDK's type of the cancelled event leaves it out.
      const { event: trigger } = event.data as { event?: { data?: { messageId?: Id<"messages"> } } };
      const messageId = trigger?.data?.messageId;
      if (!internalKey || !messageId) return;
      const snapshotId = await convex.query(api.agentTasks.getSeedSnapshot, { internalKey, messageId });
      // Worker sandboxes only start from a snapshot; a foundation still installing ends its own.
      if (snapshotId) await cleanupSwarmSandboxes({ messageId, snapshotId });
    });
  },
);
