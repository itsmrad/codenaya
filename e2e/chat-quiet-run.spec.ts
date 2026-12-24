import { expect, test } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";

import { api } from "../convex/_generated/api";
import { hasInternalKey } from "./chat-fixtures";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";

// Nothing is recorded while a model thinks, so a quiet run is a live run: a new
// message waits for it instead of cancelling it. A lost connection says so.
test.describe("chat when an agent run goes quiet", () => {
  test.skip(
    !hasClerkCredentials() || !hasInternalKey(),
    "Needs CLERK_SECRET_KEY, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CODENAYA_CONVEX_INTERNAL_KEY",
  );

  test("keeps the run after 11 quiet minutes, and says Reconnecting while offline", async ({ page, context }) => {
    test.setTimeout(180_000);
    const errors = collectConsoleErrors(page);
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY!;

    await signIn(page);

    // A project of its own, with one conversation (so the active one) whose
    // run made some progress and then went silent. In the shared fixture
    // project another spec's newer conversation could become the active one.
    const user = await userConvexClient(page);
    const project = await user.mutation(api.projects.create, {
      name: `e2e-quiet-run-${Date.now()}`,
    });
    const system = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
    const conversationId = await user.mutation(api.conversations.create, {
      projectId: project,
      title: `Quiet run check ${Date.now()}`,
    });
    const create = (role: "user" | "assistant", content: string) =>
      system.mutation(api.system.createMessage, {
        internalKey,
        conversationId,
        projectId: project,
        role,
        content,
        status: role === "assistant" ? "processing" : undefined,
      });
    await create("user", "Build a habit tracker");
    const runId = await create("assistant", "");
    const now = Date.now();
    await system.mutation(api.system.upsertMessageSteps, {
      internalKey,
      messageId: runId,
      steps: [
        { id: "folder", kind: "tool", tool: "createFolder", targets: ["src"], status: "done", startedAt: now, endedAt: now },
        { id: "files", kind: "tool", tool: "createFiles", targets: ["src/App.tsx"], status: "running", startedAt: now },
      ],
    });

    try {
      // Fake timers from the start, so the 11 minutes can be jumped over.
      await page.clock.install();
      await page.goto(`/projects/${project}?engine=webcontainer`);
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      const composer = page.getByPlaceholder("Describe a change or ask a question…");
      const run = page.locator('[data-run-status="running"]');
      const stop = page.getByRole("button", { name: "Stop", exact: true });
      const reconnecting = run.getByRole("button").getByText("Reconnecting…");
      await expect(run).toBeVisible({ timeout: 60_000 });
      await expect(stop).toBeVisible();

      await page.clock.fastForward("11:00");
      await expect(run.getByText("Taking longer than usual")).toBeVisible();
      await expect(page.getByText(/Stopped responding|Taking too long/)).toHaveCount(0);
      await expect(stop).toBeVisible();

      // A message can still be sent, without stopping the run. Answered here, so it needs no model:
      // chat-message-queue.spec.ts covers the waiting list.
      let sends = 0;
      await page.route("**/api/messages", async (route) => {
        sends += 1;
        await route.fulfill({ json: { success: true, queued: true } });
      });
      await composer.fill("Add a footer");
      await composer.press("Enter");
      await expect.poll(() => sends).toBe(1);
      await expect(run).toBeVisible();

      await expect(reconnecting).toHaveCount(0);
      await context.setOffline(true);
      await expect(reconnecting).toBeVisible({ timeout: 10_000 });
      await page.clock.fastForward("11:00");
      await expect(reconnecting).toBeVisible();
      await expect(page.getByText(/Stopped responding|Taking too long|Taking longer/)).toHaveCount(0);

      await context.setOffline(false);
      await expect(reconnecting).toHaveCount(0, { timeout: 5_000 });
      await expect(run).toBeVisible();
    } finally {
      await context.setOffline(false);
      await system.mutation(api.system.updateMessageStatus, {
        internalKey,
        messageId: runId,
        status: "cancelled",
      });
      await user.mutation(api.projects.remove, { id: project }).catch(() => {});
    }

    // The WebContainer preview iframe serves the generated app, not ours. Requests fail while offline.
    expect(errors.filter((error) => !/webcontainer-api\.io|ERR_INTERNET_DISCONNECTED|WebSocket/.test(error))).toEqual([]);
  });
});
