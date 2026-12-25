import path from "node:path";

import { api } from "../../convex/_generated/api";
import { type App, expect, KEY, test } from "../harness";

/** What the other journeys leave open: the second step of each. */

const openCode = async (app: App) => {
  await app.open();
  await app.page.getByRole("tab", { name: "Code", exact: true }).click();
  const explorer = app.page.getByTestId("file-explorer");
  await expect(explorer).toBeVisible();
  return { explorer, row: (name: string) => explorer.getByRole("button", { name, exact: true }) };
};

test("rename a folder with a file in it, delete one file, undo", async ({ app }) => {
  const { page, alice, projectId } = app;
  const files = () => alice.query(api.files.getFiles, { projectId });
  const editor = (name: string) => page.getByRole("textbox", { name: `Editor: ${name}` });
  await alice.mutation(api.files.createFolder, { projectId, name: "lib" });
  const [folder] = await files();
  await alice.mutation(api.files.createFile, { projectId, parentId: folder._id, name: "dates.ts", content: "export const today = 1;" });
  await app.file("hours.ts", "export const hours = 8;");

  const { explorer, row } = await openCode(app);
  await row("lib").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename..." }).click();
  await explorer.getByLabel("Rename folder").fill("utils");
  await page.keyboard.press("Enter");
  await expect(row("utils")).toBeVisible();
  await expect(row("lib")).toHaveCount(0);

  // A new page reads the folder and its file from the database.
  await openCode(app);
  await row("utils").click();
  await row("dates.ts").click();
  await expect(editor("dates.ts")).toHaveText("export const today = 1;");
  expect((await files()).find(({ name }) => name === "dates.ts")!.parentId).toBe(folder._id);

  await row("hours.ts").click();
  await expect(editor("hours.ts")).toBeVisible();
  await row("hours.ts").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete..." }).click();
  await page.getByRole("alertdialog", { name: 'Delete "hours.ts"?' }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Deleted hours.ts")).toBeVisible();
  await expect(row("hours.ts")).toHaveCount(0);
  await expect(editor("hours.ts"), "its tab closes with it").toHaveCount(0);
  expect((await files()).map(({ name }) => name).sort()).toEqual(["dates.ts", "utils"]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Restored hours.ts")).toBeVisible();
  await row("hours.ts").click();
  await expect(editor("hours.ts")).toHaveText("export const hours = 8;");
});

test("an export that fails, is tried again and cancelled", async ({ app }) => {
  const { page, t, projectId } = app;
  const status = (value?: "exporting" | "failed" | "cancelled", error?: string) =>
    t.mutation(api.system.updateExportStatus, { internalKey: KEY, projectId, status: value, error });
  // As the routes do.
  app.routes["/api/projects/security-scan"] = () => ({ findings: [] });
  app.routes["/api/github/export"] = async () => { await status("exporting"); };
  app.routes["/api/github/export/reset"] = async () => { await status(); };
  app.routes["/api/github/export/cancel"] = async () => { await status("cancelled"); };
  const create = page.getByRole("button", { name: "Create Repository" });
  const sent = (route: string) => app.posts.filter((post) => post.path === `/api/github/export${route}`).map(({ body }) => body);

  await app.open();
  await app.press("Export");
  await create.click();
  await expect(page.getByText("Export started...")).toBeVisible();
  await status("failed", "A repository with this name already exists.");
  await app.refresh();
  await expect(page.getByRole("alert").filter({ hasText: "A repository with this name already exists." })).toBeVisible();
  await app.look("export-failed");

  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText("Unable to export", { exact: true })).toHaveCount(0);
  await expect.poll(() => sent("/reset")).toEqual([{ projectId }]);
  await app.refresh();
  // Retry closes the panel. A phone is then back in the project menu, which has the same button.
  await expect(create).toHaveCount(0);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByLabel("Repository Name").fill("bakery-2");
  await create.click();
  await expect.poll(() => sent("").length).toBe(2);
  expect(sent("")[1]).toMatchObject({ projectId, repoName: "bakery-2" });
  await app.refresh();
  await expect(page.getByText("Exporting to GitHub...")).toBeVisible();

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.poll(() => sent("/cancel")).toEqual([{ projectId }]);
  await app.refresh();
  await expect(page.getByText("Exporting to GitHub...")).toHaveCount(0);
  await expect(create, "ready for another try").toBeEnabled();
});

test("publish with a screenshot, another person remixes, and the first project goes", async ({ app }) => {
  const { page, t, alice, projectId } = app;
  const text = "export default function Page() { return null }";
  await app.file("page.tsx", text);
  const picture = await app.picture("a picture");
  await t.run((ctx) => ctx.db.insert("files", { projectId, name: "bread.png", type: "file", storageId: picture, updatedAt: 1 }));
  app.routes["/api/projects/security-scan"] = () => ({ findings: [] });
  await page.route("**/api/storage/upload**", async (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ headers });
    return route.fulfill({ headers, json: { storageId: await app.picture("a screenshot") } });
  });

  await app.open();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Publish to Showcase" });
  await dialog.getByLabel("Title").fill("Bread of the day");
  await dialog.locator("input[type=file]").setInputFiles(path.join(__dirname, "../../public/og.png"));
  await expect(dialog.getByText("Uploaded")).toBeVisible();
  await dialog.getByLabel("Category").press("Enter");
  await page.getByRole("option", { name: "Blog" }).press("Enter");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Published to showcase!")).toBeVisible();
  const [entry] = await t.run((ctx) => ctx.db.query("showcaseProjects").collect());
  expect(await t.run(async (ctx) => (await ctx.storage.get(entry.previewImageId!))!.text())).toBe("a screenshot");

  const bob = app.visitor = t.withIdentity({ subject: "user_bob" });
  await page.goto("/");
  // Without a project of their own, a person sees the community on the start page itself, not in a tab.
  await page.getByRole("button", { name: /Bread of the day/ }).click({ timeout: 30_000 });
  await page.getByRole("dialog").getByRole("button", { name: "Remix", exact: true }).click();
  await expect(page).toHaveURL(/\/projects\/[^/]+$/, { timeout: 30_000 });
  const copy = (await t.run((ctx) => ctx.db.query("projects").collect())).find(({ ownerId }) => ownerId === "user_bob")!;
  expect(new URL(page.url()).pathname).toBe(`/projects/${copy._id}`);
  const named = async (name: string) => (await bob.query(api.files.getFiles, { projectId: copy._id })).find((file) => file.name === name)!;
  await expect.poll(async () => (await named("bread.png")).storageId, "a picture of its own").not.toBe(picture);

  await alice.mutation(api.projects.remove, { id: projectId });
  await expect.poll(() => t.run((ctx) => ctx.db.get(projectId))).toBeNull();
  expect(await t.run((ctx) => ctx.storage.get(picture))).toBeNull();
  const { storageId } = await named("bread.png");
  expect(await t.run(async (ctx) => (await ctx.storage.get(storageId!))!.text())).toBe("a picture");
  expect(await bob.query(api.files.getFile, { id: (await named("page.tsx"))._id })).toMatchObject({ content: text });

  await page.reload();
  await page.getByRole("tab", { name: "Code", exact: true }).click({ timeout: 30_000 });
  await expect(page.getByTestId("file-explorer").getByRole("button", { name: "bread.png", exact: true })).toBeVisible();
});

test("a key in the chat is not sent, but stored under a name", async ({ app }) => {
  const { page, t, projectId } = app;
  const key = "k1".repeat(10);
  const sent = (route: string) => app.posts.filter((post) => post.path === route).map(({ body }) => body);
  await app.open();
  await app.box.fill(`Use my api key: ${key}`);
  await app.box.press("Enter");
  await expect(page.getByText("Store it with the button above your text, then send.")).toBeVisible();
  await expect(app.box, "the text stays").toHaveValue(`Use my api key: ${key}`);
  expect(sent("/api/messages")).toEqual([]);
  await app.look("chat-key-refused");

  await page.getByRole("button", { name: "Store as API_KEY" }).click();
  await expect(app.box).toHaveValue("Use my api key: API_KEY");
  expect(sent("/api/env-vars")).toEqual([{ projectId, key: "API_KEY", value: key }]);

  // The server looks again, and answers like this when it finds a key the page did not.
  app.routes["/api/messages"] = () => Response.json({ code: "credential_detected" }, { status: 422 });
  await app.box.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Integrations" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Credentials cannot be sent in chat.")).toBeVisible();
  await expect(app.box, "the text stays, to take the key out").toHaveValue("Use my api key: API_KEY");
  expect(sent("/api/messages")).toMatchObject([{ message: "Use my api key: API_KEY" }]);
  expect(await t.run((ctx) => ctx.db.query("messages").collect())).toEqual([]);
});
