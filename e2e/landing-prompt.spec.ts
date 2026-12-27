import { expect, test, type Page } from "@playwright/test";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { PENDING_PROMPT_KEY } from "../src/features/projects/utils/pending-prompt";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";

const SMOKE_PROMPT = "e2e landing smoke, simple look: reply OK and change nothing.";

const pendingPrompt = (page: Page) =>
  page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw).value as string : null;
  }, PENDING_PROMPT_KEY);

/** Types a prompt into the landing hero and submits it. */
const submitHeroPrompt = async (page: Page, prompt: string) => {
  const composer = page
    .getByRole("textbox", { name: "Describe what you want to build" })
    .first();
  await composer.fill(prompt);
  await composer.press("Enter");
};

test.describe("landing hero prompt", () => {
  test("the hero composer controls fit the box at 360 to 1700 px", async ({ page }) => {
    await page.goto("/");
    const card = page.getByTestId("prompt-composer").first();
    const modes = card.getByRole("radiogroup", { name: "Message mode" });
    const model = card.getByRole("button", { name: /^Model:/ });
    const start = card.getByRole("button", { name: "Start", exact: true });
    // The longest name in the catalog is the hardest to fit.
    await model.click();
    const names = await card.getByRole("option").locator("span.truncate").allTextContents();
    const longest = names.reduce((a, b) => (b.length > a.length ? b : a));
    await card.getByRole("option", { name: longest }).click();
    await expect(model).toHaveAccessibleName(`Model: ${longest}`);

    for (const width of [360, 375, 390, 400, 701, 768, 1280, 1700]) {
      await page.setViewportSize({ width, height: 900 });
      for (const prompt of ["", "a kanban board app"]) {
        await card.getByRole("textbox").fill(prompt);
        await expect(async () => {
          const frame = (await card.boundingBox())!;
          const [m, n, s] = await Promise.all([modes, model, start].map(async (item) => (await item.boundingBox())!));
          const middle = (box: typeof m) => box.y + box.height / 2;
          expect(m.x, `${width}px: inside the box`).toBeGreaterThanOrEqual(frame.x);
          expect(s.x + s.width, `${width}px: inside the box`).toBeLessThanOrEqual(frame.x + frame.width);
          expect(n.x + n.width, `${width}px: no overlap`).toBeLessThanOrEqual(s.x + 0.5);
          expect(Math.abs(middle(n) - middle(s)), `${width}px: model beside Start`).toBeLessThanOrEqual(1.5);
          if (width <= 480) {
            // Phones give the modes a row of their own, so the model is readable in full.
            expect(m.y + m.height, `${width}px: modes above`).toBeLessThanOrEqual(s.y + 0.5);
            const cut = await model.getByText(longest).evaluate((name) => name.scrollWidth > name.clientWidth);
            expect(cut, `${width}px: ${longest} is cut`).toBe(false);
          } else {
            expect(m.x + m.width, `${width}px: no overlap`).toBeLessThanOrEqual(n.x + 0.5);
            expect(Math.abs(middle(m) - middle(s)), `${width}px: one line`).toBeLessThanOrEqual(1.5);
          }
        }).toPass({ timeout: 5_000 });
      }
    }
  });

  test("a signed-out prompt is kept and routes to sign-in on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const errors = collectConsoleErrors(page);
    await page.goto("/");

    await submitHeroPrompt(page, "A recipe app");

    await expect(page).toHaveURL(/\/sign-in/);
    // Only the words: the look is read from them.
    const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), PENDING_PROMPT_KEY);
    expect(saved).toEqual({ value: "A recipe app", savedAt: expect.any(Number) });
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
  });

  // #252: the auth pages show what will start, without consuming it.
  test("the auth pages show the pending prompt as text and leave it for the dashboard", async ({ page }) => {
    const prompt = 'A <script>alert("x")</script> recipe app';
    await page.goto("/");
    await submitHeroPrompt(page, prompt);
    await expect(page).toHaveURL(/\/sign-in/);

    // Their own words are the page's headline.
    await expect(page.getByRole("heading", { level: 1, name: prompt })).toBeVisible();
    await expect(page.getByText("It starts building right after you sign in")).toBeVisible();
    expect(await pendingPrompt(page)).toBe(prompt);

    await page.goto("/sign-up");
    await expect(page.getByRole("heading", { level: 1, name: prompt })).toBeVisible();
    await expect(page.getByText("It starts building right after you sign up")).toBeVisible();
  });

  test("the auth pages show the pending prompt before the app's code arrives", async ({ page }) => {
    const prompt = 'A <b>recipe</b> app';
    await page.addInitScript(
      ([key, value]) => localStorage.setItem(key, JSON.stringify({ value, savedAt: Date.now() })),
      [PENDING_PROMPT_KEY, prompt],
    );
    await page.route("**/_next/static/chunks/**/*.js*", (route) => route.abort());
    await page.goto("/sign-up");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(prompt);
  });

  test("the auth pages show our own line without a pending prompt", async ({ page }) => {
    await page.goto("/sign-in");
    await page.evaluate((key) => localStorage.removeItem(key), PENDING_PROMPT_KEY);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your apps are where you left them" })).toBeVisible();
    await expect(page.getByText("It starts building")).toHaveCount(0);
  });

  test("a model picked signed out is kept with the prompt", async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.goto("/");

    await page.getByRole("button", { name: /^Model:/ }).first().click();
    await page.getByRole("listbox", { name: "Model" }).getByRole("option").last().click();
    // useAgentModel's storage key: the dashboard reads the pick from here after sign-in.
    const stored = () => page.evaluate(() => localStorage.getItem("codenaya:agent-model"));
    const picked = await stored();
    expect(JSON.parse(picked ?? "null")).toEqual({ modelId: expect.any(String) });

    await submitHeroPrompt(page, "A recipe app");

    await expect(page).toHaveURL(/\/sign-in/);
    expect(await pendingPrompt(page)).toBe("A recipe app");
    expect(await stored()).toBe(picked);
    expect(errors).toEqual([]);
  });

  test.describe("after sign-in", () => {
    test.skip(!hasClerkCredentials(), "needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

    test("an expired pending prompt never creates a project", async ({ page }) => {
      await signIn(page);
      await page.goto("/");
      await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({
        value: "An abandoned app", savedAt: Date.now() - 60 * 60 * 1000 - 1,
      })), PENDING_PROMPT_KEY);
      const requests: string[] = [];
      await page.route("**/api/projects/create-with-prompt", async (route) => {
        requests.push(route.request().url());
        await route.abort();
      });
      await page.reload();
      await expect(page.getByTestId("prompt-composer")).toBeVisible();
      expect(await pendingPrompt(page)).toBeNull();
      expect(requests).toEqual([]);
    });

    test("the dashboard creates the pending project and opens it", async ({ page }) => {
      test.setTimeout(120_000);
      await page.goto("/");
      await submitHeroPrompt(page, SMOKE_PROMPT);
      await expect(page).toHaveURL(/\/sign-in/);

      let release!: () => void;
      const ready = new Promise<void>((resolve) => { release = resolve; });
      await page.route("**/api/projects/create-with-prompt", async (route) => {
        await ready;
        await route.continue();
      });
      await signIn(page); // The helper navigates to the dashboard.

      await expect(page.getByRole("heading", { name: "Starting your build" })).toBeVisible();
      await expect(page.getByRole("status")).toContainText(SMOKE_PROMPT);
      await expect(page.getByTestId("prompt-composer")).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Start from a template" })).toHaveCount(0);
      release();
      await expect(page).toHaveURL(/\/projects\/[a-z0-9]+$/, { timeout: 30_000 });
      // Next keeps the dashboard's "Starting your build" screen in the DOM, hidden, with the same text.
      await expect(page.getByTestId("chat-panel").getByText(SMOKE_PROMPT)).toBeVisible({ timeout: 30_000 });
      expect(await pendingPrompt(page)).toBeNull();

      const projectId = page.url().split("/").pop() as Id<"projects">;
      const user = await userConvexClient(page);
      await user.mutation(api.projects.remove, { id: projectId }).catch(() => {});
    });
  });
});
