import { expect, test } from "@playwright/test";

import { PENDING_PROMPT_KEY } from "../src/features/projects/utils/pending-prompt";
import { hasClerkCredentials, signIn } from "./clerk-auth";

for (const [device, viewport, columns] of [
  ["a computer", { width: 1280, height: 900 }, 4],
  ["a phone", { width: 390, height: 844 }, 2],
] as const) {
  test.describe(`style gallery on ${device}`, () => {
    test.use({ viewport });

    test("a style picked signed out is on the button and kept with the prompt", async ({ page }) => {
      await page.goto("/");
      const card = page.getByTestId("prompt-composer").first();
      const prompt = card.getByRole("textbox", { name: "Describe what you want to build" });
      const button = card.getByRole("button", { name: /^Style/ });
      const gallery = page.getByRole("dialog", { name: "Pick a style" });
      const styles = gallery.getByRole("radio");

      await prompt.fill("a pixel art to-do list");
      await button.press("Enter");
      await expect(gallery).toBeVisible();
      await expect(styles.first()).toHaveAccessibleName("Choose for me");
      await expect(styles.first()).toBeChecked();
      // The one that fits the words comes next.
      await expect(styles.nth(1)).toHaveAccessibleName("Pixel game");
      await expect.poll(() => styles.nth(1).locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(640);

      const boxes = await Promise.all([0, 1, 2, 3, 4].map(async (index) => (await styles.nth(index).boundingBox())!));
      expect(boxes.filter(({ y }) => Math.abs(y - boxes[0].y) < 1)).toHaveLength(columns);
      for (const { x, width, height } of boxes) {
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x + width).toBeLessThanOrEqual(viewport.width);
      }

      // Arrow keys move the choice and leave the gallery open; Enter takes it.
      await expect(styles.first()).toBeFocused();
      await page.keyboard.press("ArrowRight", { delay: 50 });
      await expect(styles.nth(1)).toBeFocused();
      await expect(gallery).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(gallery).toHaveCount(0);
      await expect(button).toHaveAccessibleName("Style: Pixel game");
      await expect(button).toBeFocused();

      // It opens again on the picked style, and Escape changes nothing.
      await button.press("Enter");
      await expect(gallery.getByRole("radio", { name: "Pixel game" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(gallery).toHaveCount(0);
      await expect(button).toBeFocused();
      await expect(button).toHaveAccessibleName("Style: Pixel game");

      await button.click();
      await gallery.getByRole("radio", { name: "Bright shop" }).click();
      await expect(gallery).toHaveCount(0);
      await expect(button.getByText("Bright shop")).toBeVisible();

      // The row still fits, and a plan has no style.
      const [frame, box] = [(await card.boundingBox())!, (await button.boundingBox())!];
      expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
      await card.getByRole("radio", { name: "Ask / Plan", exact: true }).click();
      await expect(button).toHaveCount(0);
      await card.getByRole("radio", { name: "Build", exact: true }).click();
      await expect(button).toHaveAccessibleName("Style: Bright shop");

      await prompt.press("Enter");
      await expect(page).toHaveURL(/\/sign-in/);
      const saved = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), PENDING_PROMPT_KEY);
      expect(saved).toMatchObject({ value: "a pixel art to-do list", designKit: "bright-shop" });
    });

    test("a style picked on the dashboard goes out with the prompt, and can be cleared", async ({ page }) => {
      test.skip(!hasClerkCredentials(), "needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");
      await signIn(page);
      await page.goto("/");
      const main = page.getByRole("main");
      const button = main.getByRole("button", { name: /^Style/ });
      const pick = async (name: string) => {
        await button.click();
        await page.getByRole("dialog", { name: "Pick a style" }).getByRole("radio", { name }).click();
      };
      await pick("Quiet luxury");
      await expect(button.getByText("Quiet luxury")).toBeVisible();
      await pick("Choose for me");
      await expect(button).toHaveAccessibleName("Style");
      await pick("Quiet luxury");

      // Intercepted: no project is created and no run starts.
      const sent = new Promise<Record<string, unknown>>((resolve) =>
        page.route("**/api/projects/create-with-prompt", async (route) => {
          resolve(route.request().postDataJSON());
          await route.abort();
        }),
      );
      const prompt = main.getByRole("textbox", { name: "Describe what you want to build" });
      // 8+ words, so no setup questions open first (#586).
      await prompt.fill("a kanban board app with columns, cards and drag and drop");
      await prompt.press("Enter");
      expect(await sent).toMatchObject({ designKit: "quiet-luxury" });
    });
  });
}
