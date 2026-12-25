import { api } from "../../convex/_generated/api";
import { ALICE, expect, test } from "../harness";

test("publish a project, see it in the showcase, take it out", async ({ app }) => {
  const { page, t, projectId } = app;
  await app.file("page.tsx", "export default function Page() { return null }");
  app.routes["/api/projects/security-scan"] = () => ({ findings: [] });
  const entries = () => t.run((ctx) => ctx.db.query("showcaseProjects").collect());
  await app.open();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Publish to Showcase" });
  const publish = dialog.getByRole("button", { name: "Publish", exact: true });
  await dialog.getByLabel("Title").fill("Bread of the day");
  await dialog.getByLabel("Description").fill("What the bakery has today.");
  await expect(publish, "a category is needed").toBeDisabled();
  await dialog.getByLabel("Category").press("Enter");
  await page.getByRole("option", { name: "Blog" }).press("Enter");
  await expect(dialog.getByLabel("Category")).toHaveText("Blog");
  await publish.click();
  await expect(page.getByText("Published to showcase!")).toBeVisible();
  expect(await entries()).toMatchObject([
    { projectId, ownerId: ALICE, title: "Bread of the day", description: "What the bakery has today.", category: "blog", status: "published" },
  ]);

  await page.goto("/showcase");
  await expect(page.getByRole("link", { name: /Bread of the day/ }).first()).toBeVisible({ timeout: 30_000 });

  await app.open();
  await page.getByRole("button", { name: /^Published/ }).click();
  await page.getByRole("menuitem", { name: "Unpublish" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Unpublish" }).click();
  await expect(page.getByText("Removed from the showcase")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeVisible();

  await page.goto("/showcase");
  await expect(page.getByLabel("Search showcase")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("link", { name: /Bread of the day/ })).toHaveCount(0);
  expect((await entries()).filter(({ status }) => status === "published")).toEqual([]);
});

test("remix somebody else's app, with its folder and its picture", async ({ app }) => {
  const { page, t, alice } = app;
  const bob = t.withIdentity({ subject: "user_bob" });
  const source = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "Bread", ownerId: "user_bob", updatedAt: 1 });
    await ctx.db.insert("showcaseProjects", {
      projectId, ownerId: "user_bob", ownerName: "Bob Builder", title: "Bread of the day", description: "", techStack: [], designStyle: [],
      category: "tool", upvotes: 0, downvotes: 0, viewCount: 0, importCount: 0, status: "published", publishedAt: Date.now(), updatedAt: Date.now(),
    });
    return projectId;
  });
  await bob.mutation(api.files.createFolder, { projectId: source, name: "src" });
  const [folder] = await bob.query(api.files.getFiles, { projectId: source });
  await bob.mutation(api.files.createFile, { projectId: source, parentId: folder._id, name: "page.tsx", content: "export const bread = 1;" });
  const picture = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["a picture"], { type: "image/png" }));
    await ctx.db.insert("files", { projectId: source, name: "bread.png", type: "file", storageId, updatedAt: 1 });
    return storageId;
  });

  await page.goto("/");
  await page.getByRole("tab", { name: "Community" }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: /Bread of the day/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remix", exact: true }).click();
  await expect(page).toHaveURL(/\/projects\/[^/]+$/, { timeout: 30_000 });
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  const explorer = page.getByTestId("file-explorer");
  await explorer.getByRole("button", { name: "src", exact: true }).click();
  await expect(explorer.getByRole("button", { name: "page.tsx", exact: true })).toBeVisible();
  await expect(explorer.getByRole("button", { name: "bread.png", exact: true })).toBeVisible();

  const copy = (await t.run((ctx) => ctx.db.query("projects").collect())).find(({ name }) => name === "Bread of the day (imported)")!;
  expect(copy.ownerId).toBe(ALICE);
  expect(new URL(page.url()).pathname).toBe(`/projects/${copy._id}`);
  const files = () => alice.query(api.files.getFiles, { projectId: copy._id });
  const named = async (name: string) => (await files()).find((file) => file.name === name)!;
  expect(await alice.query(api.files.getFile, { id: (await named("page.tsx"))._id })).toMatchObject({ content: "export const bread = 1;" });
  // The copy gets a picture of its own, so that deleting the first project does not take it away.
  await expect.poll(async () => (await named("bread.png")).storageId).not.toBe(picture);
  const { storageId } = await named("bread.png");
  expect(await t.run(async (ctx) => (await ctx.storage.get(storageId!))!.text())).toBe("a picture");
  expect(await bob.query(api.files.getFiles, { projectId: source })).toHaveLength(3);
});
