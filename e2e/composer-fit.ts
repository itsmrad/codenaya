import { expect, type Locator, type Page } from "@playwright/test";

export const COMPOSER_WIDTHS = [320, 375, 768, 1280, 1700];

/**
 * The composer toolbar fits its card, empty and with text: every control stays inside the
 * frame, none covers another, the mode toggle is as tall as the other controls (`control`
 * names one, e.g. Clear), and the model's name is not cut.
 */
export const expectToolbarFits = async (scope: Locator, control: string) => {
  // first(): the landing page also has the CTA composer further down.
  const card = scope.getByTestId("prompt-composer").first();
  await expect(card.getByTestId("prompt-composer-framework")).toHaveCount(0);
  await expect(card.getByRole("combobox", { name: "Framework", exact: true })).toHaveCount(0);
  await expect(card.getByRole("combobox", { name: "Dictation language", exact: true })).toHaveCount(0);
  const textbox = card.getByRole("textbox", { name: "Describe what you want to build" });
  for (const prompt of ["", "a kanban board app"]) {
    await textbox.fill(prompt);
    await expect(async () => {
      await expect(card.getByRole("button", { name: "Start", exact: true })).toBeVisible();
      const toggle = await card.getByRole("radiogroup", { name: "Message mode" }).boundingBox();
      const reference = await card.getByRole("button", { name: control }).boundingBox();
      expect(toggle!.height).toBeLessThanOrEqual(reference!.height + 2);
      const problems = await card.evaluate((frame) => {
        const outer = frame.getBoundingClientRect();
        const controls = [...frame.querySelectorAll("button")]
          .filter((button) => button.checkVisibility({ visibilityProperty: true }))
          .map((button) => ({ name: button.getAttribute("aria-label") ?? button.textContent, box: button.getBoundingClientRect() }));
        const found: string[] = [];
        controls.forEach(({ name, box }, index) => {
          if (box.left < outer.left - 0.5 || box.right > outer.right + 0.5) found.push(`${name} leaves the box`);
          for (const other of controls.slice(index + 1)) {
            const across = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
            const down = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
            if (across > 0.5 && down > 0.5) found.push(`${name} covers ${other.name}`);
          }
        });
        for (const name of frame.querySelectorAll('[data-slot="select-value"], [data-slot="select-value"] *')) {
          if (name.scrollWidth > name.clientWidth + 1 && getComputedStyle(name).overflowX !== "visible") found.push("the model name is cut");
        }
        return found;
      });
      expect(problems).toEqual([]);
    }).toPass({ timeout: 5_000 });
  }
};

/** Runs `expectToolbarFits` at each width in COMPOSER_WIDTHS. */
export const expectToolbarFitsAtWidths = async (page: Page, scope: Locator, control: string) => {
  for (const width of COMPOSER_WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await expectToolbarFits(scope, control);
  }
};
