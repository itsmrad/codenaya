import { expect, test } from "@playwright/test";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";

test.describe("upload project files", () => {
  test.skip(!hasClerkCredentials(), "Needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

  test("Upload files puts a text file in the tree", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectConsoleErrors(page);
    await signIn(page);
    const user = await userConvexClient(page);
    const projectId: Id<"projects"> = await user.mutation(api.projects.create, {
      name: `e2e-upload-${Date.now()}`,
    });

    try {
      await page.goto(`/projects/${projectId}?engine=webcontainer`);
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Upload files", exact: true }).click();
      await (await chooser).setFiles({
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("hello from disk"),
      });
      await expect(page.getByText("notes.txt", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
      expect(errors.filter((error) => !error.includes("webcontainer-api.io"))).toEqual([]);
    } finally {
      await user.mutation(api.projects.remove, { id: projectId }).catch(() => {});
    }
  });
});
