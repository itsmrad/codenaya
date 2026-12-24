import path from "node:path";

import type { Page } from "@playwright/test";

import { api } from "../convex/_generated/api";
import { ALICE, type App, expect, KEY, test } from "./harness";

const SEALED = { kekProvider: "local", kekKeyId: "k", wrappedDek: "w", ciphertext: "c", iv: "i", authTag: "a" };

/** An app somebody else published. */
const published = (app: App, title: string, more: object = {}) =>
  app.t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: title, ownerId: "user_bob", updatedAt: 1 });
    return ctx.db.insert("showcaseProjects", {
      projectId, ownerId: "user_bob", ownerName: "Bob Builder", title,
      description: "Shows the opening hours, the bread of the day and a form for orders, in one page that also works offline.",
      techStack: ["Next.js", "React", "Tailwind", "TypeScript"], designStyle: ["Minimal"], category: "tool",
      upvotes: 3, downvotes: 1, viewCount: 12, importCount: 2, status: "published", publishedAt: Date.now(), updatedAt: Date.now(), ...more,
    });
  });

const closeWithEsc = async (page: Page, role: "dialog" | "alertdialog", name: string) => {
  await page.keyboard.press("Escape");
  await expect(page.getByRole(role)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName), `focus after ${name} closes`).not.toBe("BODY");
};

test("the dashboard on the first visit", async ({ app }) => {
  await app.t.run(async (ctx) => {
    await ctx.db.delete(app.chatId);
    await ctx.db.delete(app.projectId);
  });
  await app.page.goto("/");
  await expect(app.page.getByText("Import from GitHub").first()).toBeVisible({ timeout: 30_000 });
  await app.look("dashboard-first");
});

test("the dashboard with projects", async ({ app }) => {
  const { page, t } = app;
  await t.run(async (ctx) => {
    for (const name of ["A project with a rather long name that has to wrap somewhere on a small screen", "Blog", ...Array.from({ length: 7 }, (_, i) => `Shop ${i}`)]) {
      await ctx.db.insert("projects", { name, ownerId: ALICE, updatedAt: Date.now() });
    }
  });
  await published(app, "Bread of the day");
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Actions for Blog" })).toBeAttached({ timeout: 30_000 });
  await app.look("dashboard");
  await page.getByLabel("Search projects").fill("nothing like it");
  await expect(page.getByText("No projects match")).toBeVisible();
  await app.look("dashboard-no-match");
  await page.getByLabel("Search projects").fill("");

  await page.getByRole("button", { name: "Actions for Blog" }).click();
  await expect(page.getByRole("menuitem", { name: "Duplicate" })).toBeVisible();
  await app.look("dashboard-menu", "[role=menu]");
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(page.getByRole("dialog").getByRole("textbox")).toBeFocused();
  await app.look("dashboard-rename");
  await closeWithEsc(page, "dialog", "Rename");
});

test("a shared app from the dashboard, and a vote", async ({ app }) => {
  const { page } = app;
  await published(app, "Bread of the day");
  await page.goto("/");
  await page.getByRole("tab", { name: "Archived" }).click({ timeout: 30_000 });
  await expect(page.getByText("No archived projects.")).toBeVisible();
  await page.getByRole("tab", { name: "Templates" }).click();
  await expect(page.getByRole("tabpanel")).toBeVisible();
  await app.look("dashboard-templates");
  await page.getByRole("tab", { name: "Community" }).click();
  await page.getByRole("button", { name: /Bread of the day/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await app.look("showcase-detail");
  await page.getByRole("button", { name: /^Upvote/ }).click();
  await expect(page.getByRole("button", { name: "Upvote (4)" })).toHaveAttribute("aria-pressed", "true");
  await app.look("showcase-voted");
  await closeWithEsc(page, "dialog", "the shared app");
});

test("the dashboard says when nothing is left and why a copy is refused", async ({ app }) => {
  const { page, t } = app;
  // The most new projects in an hour, all archived.
  await t.run(async (ctx) => {
    for (let i = 0; i < 20; i++) await ctx.db.insert("projects", { name: `Old ${i}`, ownerId: ALICE, updatedAt: 1, archivedAt: 1 });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Actions for Bakery shop" }).click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.getByText("You can create up to 20 projects per hour. Try again later.")).toBeVisible();
  await app.look("dashboard-refused");
  await page.getByRole("button", { name: "Actions for Bakery shop" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(page.getByText("No projects here")).toBeVisible();
  await app.look("dashboard-none");
});

test("the showcase", async ({ app }) => {
  const { page } = app;
  await published(app, "Bread of the day");
  await published(app, "A shop with a rather long title that has to be cut somewhere", { category: "e-commerce", upvotes: 8 });
  await published(app, "Garden planner", { featured: true });
  await page.goto("/showcase");
  await expect(page.getByRole("link", { name: /Garden planner/ }).first()).toBeVisible({ timeout: 30_000 });
  const filters = page.getByRole("button", { name: "Filters" });
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await filters.click();
  await expect(filters).toHaveAttribute("aria-expanded", "true");
  // It fades in.
  await page.waitForTimeout(1_000);
  await app.look("showcase");
  await page.getByLabel("Search showcase").fill("garden");
  await expect(page.getByRole("link", { name: /Bread of the day/ })).toHaveCount(0);
  await app.look("showcase-search");
  await page.getByLabel("Search showcase").fill("nothing like it");
  await expect(page.getByRole("link", { name: /Garden planner/ })).toHaveCount(0);
  await app.look("showcase-empty");
});

test("publish to the showcase, with the upload from the keyboard", async ({ app }) => {
  const { page, t } = app;
  await app.file("page.tsx", "export default function Page() { return null }");
  app.routes["/api/projects/security-scan"] = () => ({ findings: [] });
  await page.route("**/api/storage/upload**", async (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers });
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["x"], { type: "image/png" })));
    return route.fulfill({ headers, json: { storageId } });
  });
  await app.open();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Title")).toBeVisible();
  await app.look("publish");
  // Before the walk to the button: Chromium has to be told to hand the picker over.
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByLabel("Description").focus();
  await page.keyboard.press("Tab");
  await expect(dialog.locator("input[type=file]")).toBeFocused();
  await app.look("publish-upload-focus");
  await page.keyboard.press("Space");
  await (await chooser).setFiles(path.join(__dirname, "../public/og.png"));
  await expect(dialog.getByText("Uploaded")).toBeVisible();
  // With the keyboard: the list ignores a mouse that presses within the moment it opens, as only a test does.
  await dialog.getByLabel("Category").press("Enter");
  await page.getByRole("option", { name: "Blog" }).press("Enter");
  await expect(dialog.getByLabel("Category")).toHaveText("Blog");
  await dialog.getByRole("button", { name: "react", exact: true }).click();
  await app.look("publish-filled");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Published to showcase!")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await app.look("published");
});

test("environment variables", async ({ app }) => {
  const { page, t, alice, projectId } = app;
  await alice.mutation(api.envVars.setPublicEnvVar, { projectId, key: "NEXT_PUBLIC_SITE_NAME", value: "Bakery" });
  await alice.mutation(api.envVars.setPublicEnvVar, { projectId, key: "NEXT_PUBLIC_A_RATHER_LONG_NAME_FOR_A_VARIABLE_ON_A_PHONE", value: "https://example.com/a/rather/long/address" });
  await t.mutation(api.system.setSecretEnvVar, {
    internalKey: KEY, projectId, ownerId: ALICE, key: "RESEND_API_KEY", secretRef: "r", maskedPreview: "re_...1234", source: "manual", ...SEALED,
  });
  await app.open();
  await page.getByRole("tab", { name: "Preview" }).click();
  if (app.phone) {
    await page.getByRole("button", { name: "Refresh options" }).click();
    await page.getByRole("menuitem", { name: "Environment variables" }).click();
  } else {
    await page.getByRole("button", { name: "Environment variables" }).click();
  }
  const dialog = page.getByRole("dialog", { name: "Environment Variables" });
  await expect(dialog.getByText("RESEND_API_KEY")).toBeVisible();
  await app.look("env-vars");
  for (const name of ["NEXT_PUBLIC_SITE_NAME", "NEXT_PUBLIC_A_RATHER_LONG_NAME_FOR_A_VARIABLE_ON_A_PHONE"]) {
    expect(await dialog.getByText(name, { exact: true }).evaluate((el) => el.scrollWidth - el.clientWidth), `cut off of ${name}`).toBeLessThanOrEqual(0);
  }
  await dialog.getByRole("button", { name: "Edit NEXT_PUBLIC_SITE_NAME" }).click();
  const value = dialog.getByLabel("Value", { exact: true });
  await expect(value).toBeFocused();
  await expect(value).toHaveValue("Bakery");
  await app.look("env-vars-edit");
  // Saved as a secret meanwhile, so the server refuses to make it public.
  await t.mutation(api.system.setSecretEnvVar, {
    internalKey: KEY, projectId, ownerId: ALICE, key: "NEXT_PUBLIC_NEW", secretRef: "n", maskedPreview: "...", source: "manual", ...SEALED,
  });
  await dialog.getByLabel("Key", { exact: true }).fill("NEXT_PUBLIC_NEW");
  await value.fill("x");
  await value.press("Enter");
  await expect(page.getByText('"NEXT_PUBLIC_NEW" is stored as a secret.')).toBeVisible();
  await app.look("env-vars-refused");
});

test("two accounts of one service", async ({ app }) => {
  const { page, t, alice, projectId } = app;
  const connect = (preview: string) =>
    t.mutation(api.system.createUserConnection, {
      internalKey: KEY, userId: ALICE, providerId: "supabase", label: "Supabase", authMode: "oauth", serverUrl: "https://mcp.supabase.com/mcp",
      credentialRef: preview, maskedPreview: preview, scopes: [], ...SEALED,
    });
  await connect("sbp_...1111");
  await connect("sbp_...2222");
  await page.goto("/settings/integrations");
  await page.getByRole("button", { name: "Your connections (2)" }).click({ timeout: 30_000 });
  await expect(page.getByText("Supabase 2", { exact: true })).toBeVisible();
  await app.look("connections");
  await page.getByRole("button", { name: "Remove Supabase 2 connection" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await app.look("connections-remove");
  await closeWithEsc(page, "alertdialog", "Remove");

  const [first, second] = await t.run((ctx) => ctx.db.query("userConnections").collect());
  await alice.mutation(api.integrations.linkConnectionToProject, { projectId, userConnectionId: first._id });
  await app.message("user", "Which tables are there?");
  const messageId = await app.message("assistant", "", { status: "processing", runModel: { modelId: "gpt-5.6-luna", label: "GPT-5.6 Luna" } });
  await app.open();
  await app.press("Integrations");
  const linked = page.getByRole("dialog").getByRole("region", { name: "Project connections" });
  await linked.getByRole("button", { name: /Supabase 2/ }).click();
  await expect(linked.getByRole("button", { name: "Edit scope for Supabase 2" })).toBeVisible();
  await app.look("project-connections");
  await linked.getByRole("button", { name: "Edit scope for Supabase 2" }).click();
  await app.look("project-connections-scope");
  await closeWithEsc(page, "dialog", "Integrations");

  const link = await t.run(async (ctx) => (await ctx.db.query("projectConnections").collect()).find((row) => row.userConnectionId === second._id)!);
  await t.mutation(api.system.createMcpApproval, {
    internalKey: KEY, projectId, messageId, projectConnectionId: link._id, providerId: "supabase", toolName: "apply_migration",
    argsPreview: '{"query":"create table orders (id bigint primary key, name text)"}', expiresAt: Date.now() + 600_000,
  });
  await app.refresh();
  await expect(page.getByText(/Supabase 2 wants to run/)).toBeVisible();
  await app.look("approval");
  await page.getByRole("button", { name: "Deny apply_migration" }).click();
  await expect(page.getByText(/Supabase 2 wants to run/)).toHaveCount(0);
});

test("picker OLD", async ({ app }) => {
  const { page, t } = app;
  await app.file("page.tsx", "export default function Page() { return null }");
  app.routes["/api/projects/security-scan"] = () => ({ findings: [] });
  await page.route("**/api/storage/upload**", async (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers });
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["x"], { type: "image/png" })));
    return route.fulfill({ headers, json: { storageId } });
  });
  await app.open();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Title")).toBeVisible();
  await app.look("publish");
  await dialog.getByLabel("Description").focus();
  await page.keyboard.press("Tab");
  await expect(dialog.locator("input[type=file]")).toBeFocused();
  await app.look("publish-upload-focus");
  await page.evaluate(() => document.addEventListener("click", (event) => console.info("CLICKED", (event.target as Element).tagName), true));
  page.on("console", (message) => { if (message.text().startsWith("CLICKED")) console.log(test.info().title, message.text()); });
  const chooser = page.waitForEvent("filechooser", { timeout: 15_000 });
  await page.keyboard.press("Space");
  await (await chooser).setFiles(path.join(__dirname, "../public/og.png"));
  await expect(dialog.getByText("Uploaded")).toBeVisible();
});

test("picker NEW", async ({ app }) => {
  const { page, t } = app;
  await app.file("page.tsx", "export default function Page() { return null }");
  app.routes["/api/projects/security-scan"] = () => ({ findings: [] });
  await page.route("**/api/storage/upload**", async (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers });
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["x"], { type: "image/png" })));
    return route.fulfill({ headers, json: { storageId } });
  });
  await app.open();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Title")).toBeVisible();
  await app.look("publish");
  // Before the walk to the button: Chromium has to be told to hand the picker over.
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByLabel("Description").focus();
  await page.keyboard.press("Tab");
  await expect(dialog.locator("input[type=file]")).toBeFocused();
  await app.look("publish-upload-focus");
  await page.evaluate(() => document.addEventListener("click", (event) => console.info("CLICKED", (event.target as Element).tagName), true));
  page.on("console", (message) => { if (message.text().startsWith("CLICKED")) console.log(test.info().title, message.text()); });
  await page.keyboard.press("Space");
  await (await chooser).setFiles(path.join(__dirname, "../public/og.png"));
  await expect(dialog.getByText("Uploaded")).toBeVisible();
});
