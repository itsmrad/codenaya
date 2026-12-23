import { expect, test, type Page } from "@playwright/test";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { PENDING_PROMPT_KEY } from "../src/features/projects/utils/pending-prompt";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { expectToolbarFitsAtWidths } from "./composer-fit";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";

const SMOKE_PROMPT = "e2e landing smoke: reply OK and change nothing.";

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
  test("the closing composer toolbar fits the card at 375 to 1700 px", async ({ page }) => {
    await page.goto("/");
    // Signed out there is no Enhance, so Clear is the reference cell.
    await expectToolbarFitsAtWidths(page, page.locator("main section").last(), "Clear prompt");
  });

  test("the hero composer row stays on one line inside the box at 360 to 1700 px", async ({ page }) => {
    await page.goto("/");
    const card = page.getByTestId("prompt-composer").first();
    const row = [
      card.getByRole("radiogroup", { name: "Message mode" }),
      card.getByRole("button", { name: /^Model:/ }),
      card.getByRole("button", { name: "Create project" }),
    ];
    await expect(row[1]).toBeVisible();
    for (const width of [360, 390, 701, 768, 1280, 1700]) {
      await page.setViewportSize({ width, height: 900 });
      for (const prompt of ["", "a kanban board app"]) {
        await card.getByRole("textbox").fill(prompt);
        await expect(async () => {
          const frame = (await card.boundingBox())!;
          let left = frame.x;
          const middles: number[] = [];
          for (const item of row) {
            const box = (await item.boundingBox())!;
            expect(box.x, `${width}px: no overlap`).toBeGreaterThanOrEqual(left - 0.5);
            left = box.x + box.width;
            middles.push(box.y + box.height / 2);
          }
          expect(left, `${width}px: inside the box`).toBeLessThanOrEqual(frame.x + frame.width);
          expect(Math.max(...middles) - Math.min(...middles), `${width}px: one line`).toBeLessThanOrEqual(1.5);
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
    expect(await pendingPrompt(page)).toBe("A recipe app");
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
  });

  // #252: the auth pages show what will start, without consuming it.
  test("the auth pages show the pending prompt as text and leave it for the dashboard", async ({ page }) => {
    const prompt = 'A <script>alert("x")</script> recipe app';
    await page.goto("/");
    await submitHeroPrompt(page, prompt);
    await expect(page).toHaveURL(/\/sign-in/);

    const note = page.getByRole("status").filter({ hasText: "Your prompt will start building right after you log in" });
    await expect(note).toBeVisible();
    await expect(note).toContainText(prompt);
    expect(await pendingPrompt(page)).toBe(prompt);

    await page.goto("/sign-up");
    await expect(page.getByRole("status").filter({ hasText: "right after sign-up" })).toBeVisible();
  });

  test("the auth pages show no prompt block without a pending prompt", async ({ page }) => {
    await page.goto("/sign-in");
    await page.evaluate((key) => localStorage.removeItem(key), PENDING_PROMPT_KEY);
    await page.reload();
    await expect(page.getByText("Your prompt will start building")).toHaveCount(0);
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
