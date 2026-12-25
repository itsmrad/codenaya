import { type App, expect, test } from "./harness";

const ORIGIN = "http://localhost:3123";

/** A project whose preview runs, and the window of "Open on phone". */
const openOnPhone = async (app: App, dependencies: object) => {
  const { page, projectId } = app;
  app.routes["/api/sandbox"] = () => new Response(`${JSON.stringify({ type: "ready", sandboxId: "sbx_1", previewUrl: `${ORIGIN}/logo.svg` })}\n`);
  await app.file("package.json", JSON.stringify({ dependencies }));
  await page.goto(`/projects/${projectId}?view=preview`);
  const button = page.getByRole("button", { name: "Open on phone" });
  if (app.phone) {
    await page.getByRole("tab", { name: "Preview" }).click({ timeout: 30_000 });
    await expect(page.locator('iframe[title="Preview"]')).toBeAttached({ timeout: 30_000 });
    // A phone is no place to scan its own code: the button starts at 768.
    await expect(button).toBeHidden();
    await app.shot("open-on-phone-not-at-390");
    await page.setViewportSize({ width: 768, height: 844 });
  }
  await expect(button).toBeEnabled({ timeout: 30_000 });
  await button.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Preview URL")).toHaveValue(`${ORIGIN}/p/${projectId}/preview`);
  return dialog;
};

test("an Expo preview opens on a phone as a page or in Expo Go", async ({ app }) => {
  const dialog = await openOnPhone(app, { expo: "58.1.5" });
  await expect(dialog.getByRole("tab", { name: "Web version" })).toHaveAttribute("aria-selected", "true");
  await app.look("open-on-phone-web", "[role=dialog]");

  await dialog.getByRole("tab", { name: "Android app" }).click();
  await expect(dialog.getByLabel("Preview URL")).toHaveValue("exps://localhost:3123");
  await expect(dialog.getByText("Anyone with this address can open the app")).toBeVisible();
  await app.look("open-on-phone-android", "[role=dialog]");
});

test("a web preview has no choice to make", async ({ app }) => {
  const dialog = await openOnPhone(app, { vite: "7.0.0" });
  await expect(dialog.getByRole("tab")).toHaveCount(0);
  await expect(dialog.getByRole("tabpanel")).toHaveCount(0);
  await app.shot("open-on-phone-web-project");
});
