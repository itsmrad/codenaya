import { expect, test } from "@playwright/test";

import { api } from "../convex/_generated/api";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { addNineProjects, userConvexClient } from "./convex-client";

test.describe("signed-in dashboard layout", () => {
  test.skip(!hasClerkCredentials(), "needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

  for (const width of [375, 768, 1440]) {
    test(`fits the viewport at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const errors = collectConsoleErrors(page);
      await signIn(page);
      await page.goto("/");

      await expect(page.getByRole("heading", { name: "What will you build?" })).toBeVisible();
      // The composer must get most of the viewport.
      const box = await page.getByTestId("prompt-composer").boundingBox();
      expect(box!.width).toBeGreaterThan(width * 0.5);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
      expect(errors).toEqual([]);
    });
  }

  for (const [width, height] of [
    [375, 812],
    [768, 1024],
    [1440, 900],
  ]) {
    for (const withPill of [true, false]) {
      test(`a recent project is fully visible at ${width}x${height} ${
        withPill ? "with" : "without"
      } the setup pill`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await signIn(page);
        const client = await userConvexClient(page);
        test.skip((await client.query(api.projects.get, {})).length === 0, "needs a project");
        await page.goto("/");
        // From 1024 px the steps stand open beside a lone project.
        const pill = page.getByRole("button", { name: /^Get started,/ }).or(page.getByRole("region", { name: "Get started" }));
        // The e2e user has no GitHub account linked, so the checklist never completes on its own.
        await expect(pill).toBeVisible();
        if (!withPill) {
          await page.evaluate(() => {
            const userId = (window as { Clerk?: { user?: { id: string } } }).Clerk!.user!.id;
            localStorage.setItem(`codenaya:firstRunDismissed:${userId}`, "1");
          });
          await page.reload();
        }

        const card = page.getByRole("region", { name: "Your projects" }).getByRole("link").first();
        await expect(card).toBeVisible();
        await expect(pill).toBeVisible({ visible: withPill });
        // Wait for the page to settle: two reads in a row agree.
        let previous = await card.boundingBox();
        await expect
          .poll(async () => {
            const current = await card.boundingBox();
            const settled = current?.y === previous?.y;
            previous = current;
            return settled;
          })
          .toBe(true);
        const box = (await card.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      });
    }
  }

  test("the dashboard tabs work from the keyboard and live in the address", async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await signIn(page);
    const client = await userConvexClient(page);
    test.skip((await client.query(api.projects.get, {})).length === 0, "needs a project");
    await page.goto("/");

    const projectsTab = page.getByRole("tab", { name: "Projects" });
    const templatesTab = page.getByRole("tab", { name: "Templates" });
    await expect(projectsTab).toHaveAttribute("aria-selected", "true");
    await projectsTab.focus();
    await page.keyboard.press("ArrowRight");
    await expect(templatesTab).toBeFocused();
    await expect(templatesTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("region", { name: "Start from a template" })).toBeVisible();

    await page.reload();
    await expect(templatesTab).toHaveAttribute("aria-selected", "true");

    // A plain visit always opens on the projects.
    await page.goto("/");
    await expect(projectsTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("region", { name: "Your projects" })).toBeInViewport();
    expect(errors).toEqual([]);
  });

  test("phones reach the projects palette from the hero", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await signIn(page);
    await page.goto("/");

    await page.getByRole("button", { name: "Find a project" }).click();
    await expect(page.getByPlaceholder("Type a command or search...")).toBeVisible();
  });

  test("project search filters the grid", async ({ page }) => {
    await signIn(page);
    const removeFillers = await addNineProjects(await userConvexClient(page));
    try {
      await page.goto("/");

      const grid = page.getByRole("region", { name: "Your projects" });
      const cards = grid.getByRole("link");
      await expect(cards.first()).toBeVisible();
      const name = (await cards.first().getByRole("paragraph").first().textContent())!;

      await grid.getByRole("searchbox", { name: "Search projects" }).fill(name);
      await expect(cards.first()).toContainText(name);
      await grid.getByRole("searchbox", { name: "Search projects" }).fill("zz-no-such-project-zz");
      await expect(grid.getByText(/No projects match/)).toBeVisible();
    } finally {
      await removeFillers();
    }
  });

  test("on phones a project is a row, with its menu beside the name", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    const removeFillers = await addNineProjects(await userConvexClient(page));
    try {
      await page.goto("/");

      const grid = page.getByRole("region", { name: "Your projects" });
      const third = (await grid.getByRole("link").nth(2).boundingBox())!;
      expect(third.y + third.height).toBeLessThanOrEqual(844);

      const menu = grid.getByRole("button", { name: /^Actions for/ }).first();
      await expect(menu).toHaveCSS("opacity", "1");
      const button = (await menu.boundingBox())!;
      expect(Math.min(button.width, button.height)).toBeGreaterThanOrEqual(44);
      const name = (await grid.getByRole("link").first().getByRole("paragraph").boundingBox())!;
      expect(name.x + name.width).toBeLessThanOrEqual(button.x);
    } finally {
      await removeFillers();
    }
  });

  test("the community showcase has its own page", async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await signIn(page);
    await page.goto("/showcase");

    await expect(page.getByRole("heading", { name: "Community showcase" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Search showcase" })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
