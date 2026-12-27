import { expect, test } from "@playwright/test";

import { api } from "../convex/_generated/api";
import { EMPTY_CHAT_TITLE, hasInternalKey, seedSwarmConversation, setChatPanelWidth } from "./chat-fixtures";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";

// A swarm's helpers in the chat: seeded agentTasks rows stream status changes in, and
// the composer's Swarm mode sends mode "swarm". No LLM runs.
// Scroll, focus, phone and keyboard are in browser-harness/journeys/helpers.spec.ts.
test.describe("swarm helpers in the chat", () => {
  test.skip(
    !hasClerkCredentials() || !hasInternalKey(),
    "Needs CLERK_SECRET_KEY, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CODENAYA_CONVEX_INTERNAL_KEY",
  );

  test("shows helpers live, opens their windows and cancels unfinished ones", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectConsoleErrors(page);
    await signIn(page);
    const user = await userConvexClient(page);
    const projectId = await user.mutation(api.projects.create, { name: `e2e-swarm-board-${Date.now()}` });
    try {
      // A second seed must work even if this Clerk user has a live earlier seed.
      const previous = await seedSwarmConversation(page, projectId);
      const swarm = await seedSwarmConversation(page, projectId);
      const previousMessages = await user.query(api.conversations.getMessages, { conversationId: previous.conversationId });
      expect(previousMessages.find((message) => message.mode === "swarm")?.status).toBe("cancelled");
      await page.goto(`/projects/${projectId}?engine=webcontainer`);
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });

      const chat = page.getByTestId("chat-panel");
      const line = (title: string, status: string) => chat.getByRole("button", { name: `Open ${title}, ${status}`, exact: true });
      const windowOf = (title: string) => chat.getByRole("region", { name: title, exact: true });
      await expect(line("Page sections, 2 workers", "Running")).toBeVisible({ timeout: 60_000 });
      await expect(line("Footer", "Queued")).toBeVisible();
      await expect(line("Hero section", "Done")).toHaveCount(0);

      await line("Page sections, 2 workers", "Running").click();
      const sections = windowOf("Page sections");
      const workers = sections.getByRole("list", { name: "Workers of Page sections" });
      await expect(workers.getByRole("button")).toHaveCount(2);
      await line("Hero section", "Done").click();
      const hero = windowOf("Hero section");
      await expect(hero.getByText("Added the hero section.")).toBeVisible();
      await expect(hero.getByText("self-check ok")).toBeVisible();
      await hero.getByRole("button", { name: "Back to Page sections" }).click();

      // A status change streams in without a reload, in the window that is open.
      await line("Pricing table", "Running").click();
      const pricing = windowOf("Pricing table");
      await expect(pricing.getByRole("button", { name: "Stop this helper" })).toBeVisible();
      await swarm.finishPricing();
      await expect(pricing.getByText("self-check skipped")).toBeVisible();
      await pricing.getByText("Details").click();
      await expect(pricing.getByText("skipped (limit of 2 per run reached)", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(line("Pricing table", "Done")).toBeFocused();
      await page.keyboard.press("Escape");

      // Stopping the parent run shows its unfinished helpers as cancelled.
      await swarm.cancel();
      await expect(line("Footer", "Cancelled")).toBeVisible();
    } finally {
      await user.mutation(api.projects.remove, { id: projectId }).catch(() => {});
    }
    expect(errors.filter((error) => !error.includes("webcontainer-api.io"))).toEqual([]);
  });

  test("the Swarm toggle sends mode swarm", async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await signIn(page);
    const user = await userConvexClient(page);
    const projectId = await user.mutation(api.projects.create, { name: `e2e-swarm-toggle-${Date.now()}` });
    try {
      // Intercepted: the route's own swarm support is S3's, and no run starts here.
      const sent = new Promise<Record<string, unknown>>((resolve) =>
        page.route("**/api/messages", async (route) => {
          resolve(route.request().postDataJSON());
          await route.abort();
        }),
      );
      await page.goto(`/projects/${projectId}?engine=webcontainer`);
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      await page.getByRole("button", { name: "New conversation" }).click();
      await expect(page.getByText(EMPTY_CHAT_TITLE)).toBeVisible();

      const modes = page.getByRole("radiogroup", { name: "Message mode" });
      await modes.getByRole("radio", { name: "Build" }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(modes.getByRole("radio", { name: "Ask / Plan", exact: true })).toBeChecked();
      await modes.getByRole("radio", { name: "Swarm" }).click();
      await expect(modes.getByRole("radio", { name: "Swarm" })).toBeChecked();
      await expect(modes.getByRole("radio", { name: "Build" })).not.toBeChecked();

      const input = page.getByPlaceholder("Describe a change or ask a question…");
      await input.fill("landing page");
      const picker = page.getByRole("combobox", { name: "Agent model" });
      await picker.click();
      await expect(page.getByRole("option").first()).toBeVisible();
      const names = await page.getByRole("option").allTextContents();
      const longest = names.reduce((a, b) => a.length >= b.length ? a : b);
      await page.getByRole("option", { name: longest, exact: true }).first().click();
      await expect(picker).toHaveText(longest);
      const send = page.getByRole("button", { name: "Send", exact: true });
      // Cover narrow panels and the mode-label / keyboard-hint breakpoints.
      for (const width of [320, 480, 560, 640]) {
        await setChatPanelWidth(page, width);
        const pickerBox = (await picker.boundingBox())!;
        const sendBox = (await send.boundingBox())!;
        expect(pickerBox.width).toBeGreaterThanOrEqual(64);
        expect(pickerBox.x + pickerBox.width).toBeLessThanOrEqual(sendBox.x);
        expect(await page.locator(".chat-composer [data-align=block-end]").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await picker.click();
        const listbox = page.getByRole("listbox");
        await expect(listbox).toBeVisible();
        // Radix moves focus into the content just after it shows; an Escape sent before that is lost.
        await expect(page.getByRole("option", { selected: true })).toBeFocused();
        await expect(async () => {
          await page.keyboard.press("Escape");
          await expect(listbox).toBeHidden({ timeout: 1_000 });
        }).toPass();
        await send.click({ trial: true });
      }
      await send.click();
      expect(await sent).toMatchObject({ message: "landing page", mode: "swarm" });
    } finally {
      await user.mutation(api.projects.remove, { id: projectId }).catch(() => {});
    }
  });
});
