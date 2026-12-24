import { expect, test as base, type Page } from "@playwright/test";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";

const PENDING_REMIX_KEY = "codenaya:pendingIntent";

/**
 * `project`: the test's own published entry, deleted afterwards. Any other
 * entry may belong to a spec that is about to delete it. Published from a
 * separate signed-in page, so `page` stays signed out.
 */
const test = base.extend<{ project: { _id: Id<"showcaseProjects">; title: string } }>({
  project: async ({ browser }, provide, testInfo) => {
    testInfo.skip(
      !hasClerkCredentials() || !process.env.NEXT_PUBLIC_CONVEX_URL,
      "Needs CLERK_SECRET_KEY, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and NEXT_PUBLIC_CONVEX_URL",
    );
    const ownerPage = await browser.newPage();
    await signIn(ownerPage);
    const user = await userConvexClient(ownerPage);
    const title = `e2e public ${Date.now().toString(36)}`;
    const projectId = await user.mutation(api.projects.create, { name: title });
    try {
      const _id = await user.mutation(api.showcase.publish, {
        projectId,
        title,
        description: "e2e public showcase seed",
        techStack: [],
        designStyle: [],
        category: "tool",
      });
      await provide({ _id, title });
    } finally {
      // A new client: the first one's token can expire while the test runs.
      await (await userConvexClient(ownerPage)).mutation(api.projects.remove, { id: projectId });
      await ownerPage.close();
    }
  },
});

/** Deletes the project a Remix just opened, so runs don't pile up copies. */
const removeRemixedProject = async (page: Page) => {
  const projectId = new URL(page.url()).pathname.split("/").pop() as Id<"projects">;
  await (await userConvexClient(page)).mutation(api.projects.remove, { id: projectId });
};

test.describe("public showcase (signed out)", () => {
  for (const width of [375, 768, 1440]) {
    test(`feed opens a shareable detail page at ${width}px`, async ({ page, project }) => {
      await page.setViewportSize({ width, height: 900 });
      const errors = collectConsoleErrors(page);
      await page.goto("/showcase");

      await expect(page.getByRole("heading", { name: "Community showcase" })).toBeVisible();
      // showcase-feed's newer seeds can push the entry off the first page.
      await page.getByRole("textbox", { name: "Search showcase" }).fill(project.title);
      const card = page.locator(`a[href="/showcase/${project._id}"]`);
      await card.click();

      await expect(page).toHaveURL(new RegExp(`/showcase/${project._id}$`));
      await expect(page.getByRole("heading", { name: project.title })).toBeVisible();
      const header = page.locator("header").first();
      if (width < 768) await header.getByRole("button", { name: "Toggle menu" }).click();
      const navigation = width < 768 ? page.getByRole("dialog") : header;
      await expect(navigation.getByRole("link", { name: "Showcase", exact: true })).toHaveAttribute(
        "aria-current", "page",
      );
      if (width < 768) await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: /^Upvote \(\d+\)$/ })).toBeVisible();
      await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /.+/);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBe(0);
      expect(errors).toEqual([]);
    });
  }

  test("Remix sends the visitor to sign-up and keeps the intent", async ({ page, project }) => {
    await page.goto(`/showcase/${project._id}`);
    await page.getByRole("button", { name: "Remix" }).click();

    await expect(page).toHaveURL(/\/sign-up\?redirect_url=/);
    const intent = await page.evaluate((key) => localStorage.getItem(key), PENDING_REMIX_KEY);
    expect(JSON.parse(intent!)).toEqual({ kind: "remix", source: `/showcase/${project._id}` });
  });

  test("an unknown id shows the not-found page", async ({ page }) => {
    await page.goto("/showcase/not-a-real-id");
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });
});

test.describe("showcase Remix (signed in)", () => {
  test.skip(!hasClerkCredentials(), "needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

  test("an entry without a screenshot shows its cover art, with Remix in view", async ({ page }) => {
    await signIn(page);
    const user = await userConvexClient(page);
    const projectId = await user.mutation(api.projects.create, { name: "e2e cover fallback" });
    try {
      const showcaseId = await user.mutation(api.showcase.publish, {
        projectId,
        title: "e2e cover fallback",
        description: "e2e showcase detail without a screenshot",
        techStack: [],
        designStyle: [],
        category: "tool",
      });

      await page.setViewportSize({ width: 375, height: 812 });
      const errors = collectConsoleErrors(page);
      await page.goto(`/showcase/${showcaseId}`);

      await expect(page.getByRole("heading", { name: "e2e cover fallback" })).toBeVisible();
      await expect(page.locator("article .project-cover")).toBeVisible();
      await expect(page.getByText("No preview available")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Remix" })).toBeInViewport();
      expect(errors).toEqual([]);
    } finally {
      await user.mutation(api.projects.remove, { id: projectId });
    }
  });

  test("a Remix started signed out finishes after sign-in", async ({ page, project }) => {
    await page.goto(`/showcase/${project._id}`);
    await page.getByRole("button", { name: "Remix" }).click();
    await expect(page).toHaveURL(/\/sign-up\?redirect_url=/);
    const returnTo = new URL(page.url()).searchParams.get("redirect_url")!;

    await signIn(page);
    await page.goto(returnTo);

    await expect(page).toHaveURL(/\/projects\/[a-z0-9]+$/, { timeout: 30_000 });
    await removeRemixedProject(page);
  });

  test("Copy link copies the page URL and Remix opens the copy", async ({ page, context, project }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await signIn(page);
    await page.goto(`/showcase/${project._id}`);

    await page.getByRole("button", { name: "Copy link" }).click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(new URL(`/showcase/${project._id}`, page.url()).toString());

    await page.getByRole("button", { name: "Remix" }).click();
    await expect(page).toHaveURL(/\/projects\/[a-z0-9]+$/, { timeout: 30_000 });
    await removeRemixedProject(page);
  });
});
