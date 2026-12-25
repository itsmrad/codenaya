import { expect, test } from "@playwright/test";

import { hasClerkCredentials, signIn } from "./clerk-auth";
import { hasPreviewFixtureEnv, seedPreviewProject } from "./preview-fixtures";

const PREVIEW_URL = "https://preview.e2e.test/";
/** The view reloads a new preview's frame by itself after 2.5 s, which asks too: end it only after that. */
const OWN_RELOAD_MS = 4_000;
const LAYOUTS = [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
];

test.describe("a cloud preview that ended", () => {
  test.skip(
    !hasClerkCredentials() || !hasPreviewFixtureEnv(),
    "Needs CLERK_SECRET_KEY, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, NEXT_PUBLIC_CONVEX_URL and CODENAYA_CONVEX_INTERNAL_KEY",
  );

  for (const { name, viewport } of LAYOUTS) {
    test(`says so instead of the provider's page, and restarts on a click (${name})`, async ({ page, context }, testInfo) => {
      test.setTimeout(120_000);
      await page.setViewportSize(viewport);

      let boots = 0;
      let isGone = false;
      let endsInMs = 3_600_000;
      await page.route("**/api/sandbox", async (route) => {
        boots += 1;
        isGone = false;
        const ready = { type: "ready", sandboxId: `sbx${boots}`, previewUrl: `${PREVIEW_URL}?boot=${boots}`, endsInMs };
        // Dev Strict Mode aborts the first boot request; fulfilling it then throws.
        await route.fulfill({ contentType: "application/x-ndjson", body: `${JSON.stringify(ready)}\n` }).catch(() => {});
      });
      await page.route("**/api/sandbox/*", (route) =>
        route.request().method() === "GET" && isGone
          ? route.fulfill({ status: 404, json: { error: "Sandbox not found", code: "sandbox_gone" } })
          : route.fulfill({ json: { status: "running", endsInMs } }),
      );
      await context.route(`${PREVIEW_URL}**`, (route) =>
        route.fulfill({ contentType: "text/html", body: isGone ? "<h1>502 Sandbox not found</h1>" : "<h1>Hello from the sandbox</h1>" }),
      );

      await signIn(page);
      const projectId = await seedPreviewProject(page, "e2e-preview-ended");
      await page.goto(`/projects/${projectId}`);
      await page.getByRole("tab", { name: "Preview" }).click();
      const app = page.frameLocator('iframe[title="Preview"]').getByRole("heading", { name: "Hello from the sandbox" });
      await expect(app).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(OWN_RELOAD_MS);

      // Stopped elsewhere: noticed when the frame loads again.
      isGone = true;
      const bootsBefore = boots;
      await page.getByRole("button", { name: "Refresh page", exact: true }).click();
      const notice = page.getByRole("alert").filter({ hasText: "Preview ended" });
      await expect(notice).toContainText("This preview is no longer running. Your files are saved.");
      await expect(page.getByTitle("Preview", { exact: true })).toHaveCount(0);
      expect(boots).toBe(bootsBefore);

      // Then by its time limit, on a restarted preview.
      endsInMs = 6_000;
      await notice.getByRole("button", { name: "Restart preview" }).click();
      await expect(app).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(OWN_RELOAD_MS);
      isGone = true;
      await expect(notice).toContainText("Previews stop after an hour. Your files are saved.", { timeout: 15_000 });
      await expect(page.getByTitle("Preview", { exact: true })).toHaveCount(0);

      await page.addStyleTag({ content: "nextjs-portal { display: none }" });
      for (const colorScheme of ["light", "dark"] as const) {
        await page.evaluate((isDark) => document.documentElement.classList.toggle("dark", isDark), colorScheme === "dark");
        // The colours change with a transition.
        await page.waitForTimeout(1_000);
        await testInfo.attach(`preview-ended-${viewport.width}-${colorScheme}`, { body: await page.screenshot(), contentType: "image/png" });
      }
    });
  }
});
