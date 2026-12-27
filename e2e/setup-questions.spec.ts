import { expect, type Page, test } from "@playwright/test";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";

const DETAILED_PROMPT =
  "Build a habit tracker for small teams with a weekly dashboard, streaks per person and a minimal black and white look";

/** What the answer that is picked for them tells the agent. */
const DECISION = "- Where it is kept: in the browser of this device; no sign-in and no service";

// #344: a first prompt that leaves something open gets one question; Skip costs nothing.
test.describe("setup question before the first build", () => {
  test.skip(!hasClerkCredentials(), "Needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

  test("asks only what the prompt leaves open; Skip sends it unchanged, the answer goes to the prompt and the instructions", async ({ page }) => {
    test.setTimeout(180_000);
    const errors = collectConsoleErrors(page);
    await page.setViewportSize({ width: 375, height: 800 });
    await signIn(page);
    const user = await userConvexClient(page);
    // The created project is a throwaway blank one: no real first build runs.
    const projectId: Id<"projects"> = await user.mutation(api.projects.create, { name: `e2e-setup-questions-${Date.now()}` });
    const prompts: string[] = [];
    await page.route("**/api/projects/create-with-prompt", async (route) => {
      prompts.push((route.request().postDataJSON() as { prompt: string }).prompt);
      await route.fulfill({ status: 200, json: { projectId } });
    });
    const question = page.getByRole("dialog", { name: "Should it remember things on all your devices, or only on this one?" });
    const submit = async (prompt: string) => {
      await page.goto("/");
      await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
      const composer = page.getByRole("main").getByRole("textbox", { name: "Describe what you want to build" });
      await composer.fill(prompt);
      await composer.press("Enter");
    };
    const opened = async (page: Page) => {
      await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`), { timeout: 30_000 });
    };

    try {
      // A detailed prompt builds straight away.
      await submit(DETAILED_PROMPT);
      await opened(page);
      expect(prompts).toEqual([DETAILED_PROMPT]);

      // Esc counts as Skip: the prompt goes as typed and nothing is saved.
      await submit("a habit tracker");
      await expect(question).toBeVisible();
      await page.keyboard.press("Escape");
      await opened(page);
      expect(prompts[1]).toBe("a habit tracker");
      expect((await user.query(api.projects.getById, { id: projectId })).instructions).toBeUndefined();

      // Skip does the same in one click.
      await submit("a habit tracker");
      await question.getByRole("button", { name: "Skip, just build" }).click();
      await opened(page);
      expect(prompts[2]).toBe("a habit tracker");

      // It fits 375px, and its answer is picked already.
      await submit("a habit tracker");
      await expect(question).toBeVisible();
      const box = (await question.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(375);
      await question.getByRole("button", { name: "Start building" }).click();
      await opened(page);
      expect(prompts[3]).toBe(`a habit tracker\n\nDecisions from setup:\n${DECISION}`);
      await expect
        .poll(async () => (await user.query(api.projects.getById, { id: projectId })).instructions)
        .toBe(`## Decisions from setup\n${DECISION}`);
      // The WebContainer preview iframe serves the generated app, not ours.
      expect(errors.filter((error) => !error.includes("webcontainer-api.io"))).toEqual([]);
    } finally {
      await user.mutation(api.projects.remove, { id: projectId }).catch(() => {});
    }
  });
});
