import { expect, test, type Page } from "@playwright/test";

import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";

const toc = (page: Page) => page.getByRole("navigation", { name: "On this page" });

const horizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("docs (signed out)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("opens, and moves by the sidebar and by Next", async ({ page }) => {
    const errors = collectConsoleErrors(page);
    // The first visit compiles the page in dev, which can take a while.
    await page.goto("/docs", { timeout: 60_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Docs" })).toBeVisible();

    const sidebar = page.getByRole("navigation", { name: "Docs", exact: true });
    await sidebar.getByRole("link", { name: "Quickstart" }).click();
    await expect(page).toHaveURL(/\/docs\/quickstart$/);
    await expect(page.getByRole("heading", { level: 1, name: "Quickstart" })).toBeVisible();
    await expect(sidebar.getByRole("link", { name: "Quickstart" })).toHaveAttribute("aria-current", "page");
    await expect(page).toHaveTitle(/^Quickstart/);

    const next = page.getByRole("navigation", { name: "Previous and next page" }).getByRole("link", { name: /^Next/ });
    const href = await next.getAttribute("href");
    await next.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Quickstart" })).toHaveCount(0);

    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
  });

  test("the integrations page says where a connection is linked to a project", async ({ page }) => {
    await page.goto("/docs/integrations", { timeout: 60_000 });
    await expect(page.getByRole("article")).toContainText(
      "To choose which projects can use a connection, open each project’s Integrations dialog and link it there.",
    );
  });

  // #251: the contents list follows the reader, and Cmd/Ctrl+K searches.
  test("marks the section being read, and its links scroll there", async ({ page }) => {
    await page.goto("/docs/live-preview", { timeout: 60_000 });
    await expect(toc(page).getByRole("link", { name: "The toolbar" })).toHaveAttribute("aria-current", "location");

    const clear = toc(page).getByRole("link", { name: "Clear saved data" });
    await clear.click();
    await expect(page).toHaveURL(/#clear-saved-data$/);
    await expect(page.getByRole("heading", { name: "Clear saved data" })).toBeInViewport();
    await expect(clear).toHaveAttribute("aria-current", "location");
    await expect(toc(page).getByRole("link", { name: "The toolbar" })).not.toHaveAttribute("aria-current");
    // The contents stays in view while reading.
    await expect(clear).toBeInViewport();
  });

  test("searches the text of every page with Cmd/Ctrl+K", async ({ page }) => {
    await page.goto("/docs", { timeout: 60_000 });
    await expect(page.getByRole("button", { name: /Search docs/ })).toBeVisible();
    const isMac = await page.evaluate(() => /Mac|iPod|iPhone|iPad/.test(navigator.userAgent));
    await expect(async () => {
      await page.keyboard.press(isMac ? "Meta+k" : "Control+k");
      await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1_000 });
    }).toPass();

    await page.keyboard.type("HttpOnly");
    await expect(page.getByRole("option").first()).toContainText("Clear saved data");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/docs\/live-preview#clear-saved-data$/);
    await expect(page.getByRole("heading", { name: "Clear saved data" })).toBeInViewport();
  });

  test("an old section link lands on its page", async ({ page }) => {
    await page.goto("/docs#env-vars", { timeout: 60_000 });
    await expect(page).toHaveURL(/\/docs\/environment-variables$/);
    await expect(page.getByRole("heading", { level: 1, name: "Environment variables" })).toBeVisible();
  });

  test("phones get the sidebar behind a button and the contents folded", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/docs/quickstart", { timeout: 60_000 });

    const folded = page.locator("details", { hasText: "On this page" });
    await expect(folded.getByRole("link", { name: "Change something" })).toBeHidden();
    const summary = folded.locator("summary");
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await summary.click();
    await expect(folded.getByRole("link", { name: "Change something" })).toBeVisible();

    await expect(async () => {
      await page.getByRole("button", { name: /Docs menu/ }).click();
      await expect(page.getByRole("dialog", { name: "Docs" })).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await page.getByRole("dialog", { name: "Docs" }).getByRole("link", { name: "Live preview" }).click();
    await expect(page).toHaveURL(/\/docs\/live-preview$/);
    await expect(page.getByRole("dialog", { name: "Docs" })).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "Live preview" })).toBeVisible();
  });

  test("has no horizontal scroll at 375px", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    for (const path of ["/docs", "/docs/live-preview", "/docs/keyboard-shortcuts", "/docs/troubleshooting"]) {
      await page.goto(path, { timeout: 60_000 });
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await horizontalOverflow(page), `horizontal overflow of ${path} in px`).toBe(0);
    }
  });
});

const helpMenu = (page: Page) => page.getByRole("menu");

/** Opens the navbar Help menu; the trigger works once the page hydrates. */
const openHelpMenu = async (page: Page) => {
  await expect(async () => {
    await page.getByRole("button", { name: "Help" }).click();
    await expect(helpMenu(page)).toBeVisible({ timeout: 1_000 });
  }).toPass();
};

test.describe("help menu (signed in)", () => {
  test.skip(!hasClerkCredentials(), "needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page.goto("/");
  });

  test("links to the shortcuts and bug reports", async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await openHelpMenu(page);

    await expect(helpMenu(page).getByRole("menuitem", { name: "Report a bug" })).toHaveAttribute(
      "href",
      /github\.com\/itsmrad\/codenaya\/issues\/new$/,
    );

    await helpMenu(page).getByRole("menuitem", { name: "Keyboard shortcuts" }).click();
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("the IDE navbar has the Help menu", async ({ page }) => {
    test.setTimeout(120_000);
    const projectLink = page.locator('a[href^="/projects/"]').first();
    // The project list streams in from Convex after the page renders.
    await projectLink.waitFor({ timeout: 30_000 }).catch(() => {});
    test.skip(!(await projectLink.count()), "the e2e user has no projects");
    const href = await projectLink.getAttribute("href");

    await page.goto(href!, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("tab", { name: "Code" })).toBeVisible({ timeout: 60_000 });

    await openHelpMenu(page);
    await expect(helpMenu(page).getByRole("menuitem", { name: "Keyboard shortcuts" })).toBeVisible();
    await expect(helpMenu(page).getByRole("menuitem", { name: "Report a bug" })).toBeVisible();
  });
});
