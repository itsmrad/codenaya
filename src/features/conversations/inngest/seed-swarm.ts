import { inngest } from "@/inngest/client";

import type { Id } from "../../../../convex/_generated/dataModel";
import { seedSwarmSnapshot } from "../swarm-sandbox";

export const SWARM_SEED_EVENT = "swarm/seed";

/**
 * The foundation snapshot for the workers' optional self-checks, beside a main
 * agent that doesn't wait for it. Refused once no helper works any more
 * (`agentTasks.setSeedSnapshot`), so it can't outlive the run's cleanup.
 */
export const seedSwarm = inngest.createFunction(
  { id: "seed-swarm", retries: 1, triggers: [{ event: SWARM_SEED_EVENT }] },
  async ({ event, step }) => {
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (!internalKey) return;
    const { projectId, messageId } = event.data as { projectId: Id<"projects">; messageId: Id<"messages"> };
    await step.run("swarm-foundation", () => seedSwarmSnapshot({ internalKey, projectId, messageId }));
  },
);
