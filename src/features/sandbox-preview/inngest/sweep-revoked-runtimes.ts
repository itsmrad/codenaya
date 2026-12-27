import { NonRetriableError } from "inngest";

import { sweepAgentMachines } from "@/features/agent-machine/server/machines";
import { inngest } from "@/inngest/client";

import { sweepRemovedConnections } from "../server/connected-accounts";
import { sweepPausedPreviews } from "../server/paused-previews";
import { killRevokedRuntimes } from "../server/runtime-fence";

/**
 * Backstop for env changes that no route kills after: client public saves,
 * project and account deletes, and kills that failed. It also stops what runs on
 * sandbox connections being removed, then deletes those, and kills the paused previews
 * and agent machines that are due. Every 5 minutes, one at a
 * time; each run takes a bounded batch and the next run takes the rest. Not every
 * minute: it runs whether or not anything is revoked, and every run counts
 * against the plan's monthly Inngest allowance that agent runs share.
 */
export const sweepRevokedRuntimes = inngest.createFunction(
  {
    id: "sweep-revoked-runtimes",
    triggers: [{ cron: "*/5 * * * *" }],
    concurrency: { limit: 1 },
  },
  async ({ step }) =>
    // One step for all: each step counts as a run.
    step.run("kill-revoked-runtimes", async () => {
      const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
      if (!internalKey) throw new NonRetriableError("CODENAYA_CONVEX_INTERNAL_KEY is not set");
      const [revoked, connections, paused, machines] = await Promise.allSettled([
        killRevokedRuntimes(internalKey),
        sweepRemovedConnections(internalKey),
        sweepPausedPreviews(internalKey),
        sweepAgentMachines(internalKey),
      ]);
      if (revoked.status === "rejected") throw revoked.reason;
      if (connections.status === "rejected") throw connections.reason;
      if (paused.status === "rejected") throw paused.reason;
      if (machines.status === "rejected") throw machines.reason;
      return { ...revoked.value, connections: connections.value };
    }),
);
