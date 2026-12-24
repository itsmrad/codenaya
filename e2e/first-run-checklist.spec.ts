import { expect, test, type Page } from "@playwright/test";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";

const checklistPill = (page: Page) => page.getByRole("button", { name: /^Get started,/ });

/** The checklist starts as a pill, or open beside a lone project; this opens the full card. */
const expandChecklist = async (page: Page) => {
  const checklist = page.getByRole("region", { name: "Get started" });
  await expect(checklistPill(page).or(checklist)).toBeVisible();
  if (await checklistPill(page).isVisible()) await checklistPill(page).click();
  return checklist;
};

/** Signs in and opens the dashboard with any earlier dismissal cleared. */
const openDashboard = async (page: Page) => {
  await signIn(page);
  await page.goto("/");
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("codenaya:firstRunDismissed:")) localStorage.removeItem(key);
    }
  });
  await page.reload();
  await page.waitForFunction(() => Boolean((window as { Clerk?: { session?: unknown } }).Clerk?.session));
  return userConvexClient(page);
};

test.describe("first-run checklist", () => {
  test.skip(!hasClerkCredentials(), "needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

  test("tracks the first project and stays dismissed", async ({ page }) => {
    const errors = collectConsoleErrors(page);
    const client = await openDashboard(page);
    let id: Id<"projects"> | undefined;
    if ((await client.query(api.projects.get, {})).length === 0) {
      // The steps stand there from the first visit, and the first one leads to the box.
      await expect(page.getByRole("region", { name: "Start from a template" })).toBeVisible();
      const steps = await expandChecklist(page);
      await steps.getByRole("button", { name: "Create your first app" }).click();
      await expect(page.getByRole("textbox", { name: "Describe what you want to build" })).toBeFocused();
      id = await client.mutation(api.projects.create, { name: "e2e first-run" });
      await expect(page.getByRole("tab", { name: "Projects" })).toBeVisible();
    }
    const checklist = await expandChecklist(page);
    await expect(checklist).toBeVisible();

    // The e2e user has no GitHub account linked, so the card never completes.
    await expect(
      checklist.getByRole("listitem").filter({ hasText: "Connect GitHub" }),
    ).toHaveAttribute("data-done", "false");

    await expect(
      checklist.getByRole("listitem").filter({ hasText: "Create your first app" }),
    ).toHaveAttribute("data-done", "true");

    await checklist.getByRole("button", { name: "Dismiss getting started checklist" }).click();
    await expect(checklist).toBeHidden();
    await page.reload();
    await expect(page.getByRole("heading", { name: "What will you build?" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Your projects" }).getByRole("link").first()).toBeVisible();
    await expect(checklistPill(page).or(checklist)).toHaveCount(0);
    if (id) {
      // Back to zero projects: the first-run layout returns.
      await client.mutation(api.projects.remove, { id });
      await expect(page.getByRole("tab", { name: "Projects" })).toBeHidden();
    }
    expect(errors).toEqual([]);
  });

  test("the pill expands to the full card with the same progress", async ({ page }) => {
    // Below 1024 px it is a pill for a lone project too.
    await page.setViewportSize({ width: 900, height: 900 });
    const client = await openDashboard(page);
    test.skip((await client.query(api.projects.get, {})).length === 0, "needs a project");

    const pill = checklistPill(page);
    const done = (await pill.textContent())!.match(/(\d) of 5/)![1];

    await pill.click();
    const checklist = page.getByRole("region", { name: "Get started" });
    await expect(checklist.getByRole("heading", { name: "Get started" })).toBeFocused();
    // Count only, not the decoration ("3 of 5", "[ 3 / 5 ]"); the data-done count below pins the number.
    await expect(checklist).toContainText(new RegExp(`(?<!\\d)${done}\\s*(?:of|/)\\s*5\\b`));
    await expect(checklist.locator('li[data-done="true"]')).toHaveCount(Number(done));
  });

  test("fits a 375px viewport", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const client = await openDashboard(page);
    test.skip((await client.query(api.projects.get, {})).length === 0, "needs a project");
    const checklist = await expandChecklist(page);
    await expect(checklist).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
});
