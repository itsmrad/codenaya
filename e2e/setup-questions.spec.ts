import { expect, type Page, test } from "@playwright/test";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";

const DETAILED_PROMPT =
  "Build a habit tracker for small teams with a weekly dashboard, streaks per person and a minimal black and white look";

/** What they pick below, and the answer that is picked for them. */
const decisions = (world: string) =>
  `- Style: ${world}\n- How it should feel: but with blue\n- Where it is kept: in the browser of this device; no sign-in and no service`;

// #344: a first prompt that leaves something open gets up to 3 questions, one at a time; Skip costs nothing.
test.describe("setup questions before the first build", () => {
  test.skip(!hasClerkCredentials(), "Needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

  test("ask only what the prompt leaves open; Skip sends it unchanged, answers go to the prompt and the instructions", async ({ page }) => {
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
    const questions = page.getByRole("dialog", { name: "Which of these feels like you?" });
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
      await expect(questions).toBeVisible();
      await page.keyboard.press("Escape");
      await opened(page);
      expect(prompts[1]).toBe("a habit tracker");
      expect((await user.query(api.projects.getById, { id: projectId })).instructions).toBeUndefined();

      // Skip does the same in one click.
      await submit("a habit tracker");
      await questions.getByRole("button", { name: "Skip, just build" }).click();
      await opened(page);
      expect(prompts[2]).toBe("a habit tracker");

      // The cards fit 375px and work from the keyboard.
      await submit("a habit tracker");
      await expect(questions).toBeVisible();
      const box = (await questions.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(375);
      const card = questions.getByRole("radio").first();
      await card.focus();
      await page.keyboard.press("Space");
      await expect(card).toHaveAttribute("aria-checked", "true");
      const world = (await card.innerText()).trim();
      await questions.getByLabel("Or say it in your own words").fill("but with blue");
      await page.keyboard.press("Enter");
      const need = page.getByRole("dialog", { name: "Should it remember things on all your devices, or only on this one?" });
      await need.getByRole("button", { name: "Start building" }).click();
      await opened(page);
      expect(prompts[3]).toBe(`a habit tracker\n\nDecisions from setup:\n${decisions(world)}`);
      await expect
        .poll(async () => (await user.query(api.projects.getById, { id: projectId })).instructions)
        .toBe(`## Decisions from setup\n${decisions(world)}`);
      // The WebContainer preview iframe serves the generated app, not ours.
      expect(errors.filter((error) => !error.includes("webcontainer-api.io"))).toEqual([]);
    } finally {
      await user.mutation(api.projects.remove, { id: projectId }).catch(() => {});
    }
  });
});
