import { ConvexHttpClient } from "convex/browser";
import { expect, test } from "@playwright/test";
import { api } from "../convex/_generated/api";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { userConvexClient } from "./convex-client";

// Explicit opt-in and loopback only: this fixture consumes a fresh test user's allowance.
const local = /^http:\/\/(localhost|127\.0\.0\.1):/.test(process.env.NEXT_PUBLIC_CONVEX_URL ?? "");
test("credit gates and the admitted swarm's live notice without dispatch or inference", async ({ page }) => {
  test.skip(!local || process.env.E2E_DISPATCH_UNREACHABLE !== "1" || process.env.E2E_CREDIT_LIMITS !== "true" || !hasClerkCredentials() || !process.env.CODENAYA_CONVEX_INTERNAL_KEY,
    "Needs an isolated local backend, fresh Clerk test user, enforced limits, dummy platform keys, E2E_DISPATCH_UNREACHABLE=1 and E2E_CREDIT_LIMITS=true");
  await signIn(page);
  const user = await userConvexClient(page);
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY!;
  const system = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
  const projectId = await user.mutation(api.projects.create, { name: "credit-limit-e2e" });
  try {
    const project = await system.query(api.system.getProjectById, { internalKey, projectId });
    const account = await system.query(api.credits.getForServer, { internalKey, userId: project!.ownerId });
    expect(account?.periodUsed ?? 0, "Use a fresh isolated test user").toBe(0);
    const conversationId = await user.mutation(api.conversations.create, { projectId, title: "Credit limits" });
    const fixtureProjectId = projectId;
    {
      const messageId = await system.mutation(api.system.createMessage, { internalKey, projectId: fixtureProjectId, conversationId,
        role: "assistant", content: "", status: "processing", mode: "swarm", runModel: { modelId: "auto", label: "Platform swarm" } });
      expect((await system.mutation(api.credits.claimExecution, { internalKey, projectId: fixtureProjectId, conversationId, messageId, runId: "e2e-no-dispatch" })).allowed).toBe(true);
      const charge = (costUsd: number) => system.mutation(api.credits.recordRunUsage, { internalKey, messageId, source: "platform", inputTokens: 100, outputTokens: 100, costUsd });
      await charge(1 / 150); // 19 remain.
      for (const [path, data] of [
        ["/api/messages", { conversationId, message: "Build pages", model: "auto", mode: "swarm" }],
        ["/api/projects/create-with-prompt", { prompt: "Build pages", model: "auto", mode: "swarm" }],
      ] as const) expect((await page.request.post(path, { data })).status()).toBe(402);
      await charge(20 / 150);
      await page.goto(`/projects/${fixtureProjectId}?engine=webcontainer`);
      await expect(page.getByRole("status").filter({ hasText: "Your swarm is already underway" })).toBeVisible();
      expect((await page.request.post("/api/messages", { data: { conversationId, message: "New build", model: "auto" } })).status()).toBe(402);
      expect((await system.query(api.system.getMessageById, { internalKey, messageId }))?.status).toBe("processing");
      await system.mutation(api.system.updateMessageContent, { internalKey, messageId, content: "Finished the admitted swarm." });
      await expect(page.getByText("No credits left this month", { exact: false })).toBeVisible();
      await expect(page.getByText(/Your swarm is already underway/)).toHaveCount(0);
    }
  } finally {
    await user.mutation(api.projects.remove, { id: projectId });
  }
});
