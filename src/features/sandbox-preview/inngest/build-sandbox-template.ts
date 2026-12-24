import { inngest } from "@/inngest/client";

import {
  checkTemplate, createTemplate, failTemplateBuild, reserveTemplate, startTemplate, TEMPLATE_BUILD_EVENT, type TemplateBuildJob, testTemplate,
} from "../server/template-build";

/**
 * Builds our template in a user's own E2B account, after they asked for it, and tests it. Steps
 * return only how far they got, and throw only a code: Inngest stores both. An attempt that takes
 * too long is ended by `expireTemplateBuild` in Convex, and the next check then stops here.
 */
export const buildSandboxTemplate = inngest.createFunction(
  {
    id: "build-sandbox-template",
    triggers: [{ event: TEMPLATE_BUILD_EVENT }],
    // Per user, not per connection: one user's connections must not hold every slot of the plan.
    concurrency: [{ key: "event.data.userId", limit: 1 }],
    onFailure: async ({ event, error, step }) => {
      const job = event.data.event.data as TemplateBuildJob;
      await step.run("record-failure", () => failTemplateBuild(job, error.message));
    },
  },
  async ({ event, step }) => {
    const job = event.data as TemplateBuildJob;
    if ((await step.run("reserve-template", () => reserveTemplate(job))) === "over") return;
    if ((await step.run("create-template", () => createTemplate(job))) === "over") return;
    let progress = await step.run("start-build", () => startTemplate(job));
    for (let i = 1; progress === "building"; i++) {
      // Ours take 60 to 87 s. Each sleep and check counts as a run on the Inngest plan.
      await step.sleep(`wait-${i}`, "30s");
      progress = await step.run(`check-build-${i}`, () => checkTemplate(job));
    }
    if (progress === "over") return;
    await step.run("test-template", () => testTemplate(job));
  },
);
