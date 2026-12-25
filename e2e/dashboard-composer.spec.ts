import { expect, test } from "@playwright/test";

import { api } from "../convex/_generated/api";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { expectToolbarFits, expectToolbarFitsAtWidths } from "./composer-fit";
import { userConvexClient } from "./convex-client";

const SMOKE_PROMPT = "e2e dashboard smoke, simple look: reply OK and change nothing.";

test.describe("dashboard prompt composer", () => {
  test.skip(!hasClerkCredentials(), "needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page.goto("/");
    // The dev-tools badge covers the bottom-left corner.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  });

  test("the composer toolbar fits the card at 320 to 1700 px", async ({ page }) => {
    await expectToolbarFitsAtWidths(page, page.getByRole("main"), "Enhance prompt");
  });

  test("a prompt creates a project and opens it with the agent running", async ({ page }) => {
    test.setTimeout(120_000);
    const composer = page.getByRole("main").getByRole("textbox", {
      name: "Describe what you want to build",
    });

    const main = page.getByRole("main");
    const plan = main.getByRole("radio", { name: "Ask / Plan", exact: true });
    const build = main.getByRole("radio", { name: "Build", exact: true });
    const modeStatus = main.getByRole("status", { name: "Message mode" });
    await expect(modeStatus).toHaveAttribute("aria-live", "polite");
    await expect(modeStatus).toHaveText("Build mode on");
    await composer.press("Alt+m");
    await expect(plan).toBeChecked();
    await expect(modeStatus).toHaveText("Plan mode on");
    await expect(composer).toBeFocused();
    for (const draft of ["", SMOKE_PROMPT]) {
      await composer.fill(draft);
      await composer.press("Shift+Tab");
      await expect(composer).not.toBeFocused();
      expect(await composer.evaluate((textarea) => {
        const previousControl = document.activeElement;
        return previousControl !== null && previousControl !== document.body &&
          Boolean(textarea.compareDocumentPosition(previousControl) & Node.DOCUMENT_POSITION_PRECEDING);
      })).toBe(true);
      await expect(plan).toBeChecked();
      await expect(modeStatus).toHaveText("Plan mode on");
    }
    await composer.press("Alt+m");
    await expect(build).toBeChecked();
    await expect(modeStatus).toHaveText("Build mode on");
    await composer.fill(SMOKE_PROMPT);
    await composer.press("Enter");

    await expect(page).toHaveURL(/\/projects\/[a-z0-9]+$/, { timeout: 30_000 });
    // The prompt is the first message of the project's conversation. The hidden dashboard keeps a copy in the DOM.
    await expect(page.getByTestId("chat-panel").getByText(SMOKE_PROMPT)).toBeVisible({ timeout: 30_000 });
  });

  test("the Swarm toggle starts the new project in swarm mode", async ({ page }) => {
    await page.waitForFunction(() => Boolean((window as { Clerk?: { session?: unknown } }).Clerk?.session));
    const client = await userConvexClient(page);
    // Swarm shows only while its kill switch is on.
    test.skip(!(await client.query(api.swarm.isEnabled, {})), "Swarm is switched off on this deployment");

    const main = page.getByRole("main");
    const modes = main.getByRole("radiogroup", { name: "Message mode" });
    const swarm = modes.getByRole("radio", { name: "Swarm" });
    await expect(modes.getByRole("radio", { name: "Ask / Plan", exact: true })).toBeVisible();

    // Intercepted: no project is created and no run starts.
    const sent = new Promise<Record<string, unknown>>((resolve) =>
      page.route("**/api/projects/create-with-prompt", async (route) => {
        resolve(route.request().postDataJSON());
        await route.abort();
      }),
    );
    await swarm.click();
    await expect(swarm).toBeChecked();

    const composer = main.getByRole("textbox", { name: "Describe what you want to build" });
    // 8+ words, so no setup questions open first (#586).
    await composer.fill("a kanban board app with columns, cards and drag and drop");
    await composer.press("Enter");
    expect(await sent).toMatchObject({ prompt: "a kanban board app with columns, cards and drag and drop", mode: "swarm" });
  });

  test("Ctrl+J opens the new-project dialog, which creates a project", async ({ page }) => {
    test.setTimeout(120_000);
    const dialog = page.getByRole("dialog", { name: "What do you want to build?" });
    // The shortcut listener is attached once the page hydrates.
    await expect(async () => {
      await page.keyboard.press("ControlOrMeta+j");
      await expect(dialog).toBeVisible({ timeout: 1_000 });
    }).toPass();

    const input = dialog.getByRole("textbox", { name: "Describe what you want to build" });
    await expect(input).toBeFocused();
    await expectToolbarFits(dialog, "Enhance prompt");

    await input.fill(SMOKE_PROMPT);
    await dialog.getByRole("button", { name: "Start", exact: true }).click();

    await expect(page).toHaveURL(/\/projects\/[a-z0-9]+$/, { timeout: 30_000 });
  });

  test("a user without projects sees the empty state", async ({ page }) => {
    await page.waitForFunction(() => Boolean((window as { Clerk?: { session?: unknown } }).Clerk?.session));
    const client = await userConvexClient(page);
    const projects = await client.query(api.projects.get, {});
    test.skip(projects.length > 0, "needs E2E_EMAIL set to a user without projects: the setup gives everyone else a fixture");

    await expect(page.getByRole("button", { name: "Import from GitHub" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Start from a template" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Find a project" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Get started" })).toBeVisible();
    await expect(page.getByText("No projects yet")).toHaveCount(0);
  });
});
