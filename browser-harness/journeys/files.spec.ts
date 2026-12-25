import { api } from "../../convex/_generated/api";
import { type App, expect, test } from "../harness";

/** What the database holds, not what the screen says. */
const filesOf = ({ alice, projectId }: App) => alice.query(api.files.getFiles, { projectId });
const savedText = async (app: App, name: string) => {
  const file = (await filesOf(app)).find((row) => row.name === name);
  return file && (await app.alice.query(api.files.getFile, { id: file._id }))?.content;
};

const openCode = async (app: App) => {
  await app.open();
  await app.page.getByRole("tab", { name: "Code", exact: true }).click();
  const explorer = app.page.getByTestId("file-explorer");
  await expect(explorer).toBeVisible();
  return { explorer, row: (name: string) => explorer.getByRole("button", { name, exact: true }) };
};

test("a file: create, write, close, open again, rename", async ({ app }) => {
  const { page } = app;
  const { explorer, row } = await openCode(app);
  const editor = (name: string) => page.getByRole("textbox", { name: `Editor: ${name}` });
  const text = "export const hours = 8;";

  await explorer.getByRole("button", { name: "Create file" }).click();
  await explorer.getByLabel("New file name").fill("notes.ts");
  await page.keyboard.press("Enter");
  await expect(row("notes.ts")).toBeVisible();
  await editor("notes.ts").click();
  await page.keyboard.type(text);
  await expect.poll(() => savedText(app, "notes.ts"), "saved by itself").toBe(text);
  await app.look("files-editor");

  await page.getByRole("button", { name: "Close notes.ts" }).click();
  await expect(editor("notes.ts")).toHaveCount(0);
  await row("notes.ts").click();
  await expect(editor("notes.ts")).toHaveText(text);

  // A new page has no draft left in memory: the text comes from the database.
  await openCode(app);
  await row("notes.ts").click();
  await expect(editor("notes.ts")).toHaveText(text);

  await row("notes.ts").press("Enter");
  await explorer.getByLabel("Rename file").fill("hours.ts");
  await page.keyboard.press("Enter");
  await expect(row("hours.ts")).toBeVisible();
  await expect(row("notes.ts")).toHaveCount(0);
  await expect(editor("hours.ts")).toHaveText(text);
  expect((await filesOf(app)).map(({ name }) => name)).toEqual(["hours.ts"]);
  expect(await savedText(app, "hours.ts")).toBe(text);

  // The same name twice is refused, and the first file keeps its text.
  await row("Bakery shop").hover();
  await explorer.getByRole("button", { name: "Create file" }).click();
  await explorer.getByLabel("New file name").fill("hours.ts");
  await page.keyboard.press("Enter");
  await expect(page.getByText("File already exists")).toBeVisible();
  expect(await savedText(app, "hours.ts")).toBe(text);
});

test("a folder: create, fill, delete, undo", async ({ app }) => {
  const { page } = app;
  const { explorer, row } = await openCode(app);
  const names = async () => (await filesOf(app)).map(({ name }) => name).sort();

  await explorer.getByRole("button", { name: "Create folder" }).click();
  await explorer.getByLabel("New folder name").fill("lib");
  await page.keyboard.press("Enter");
  await row("lib").click({ button: "right" });
  await page.getByRole("menuitem", { name: "New File..." }).click();
  await explorer.getByLabel("New file name").fill("dates.ts");
  await page.keyboard.press("Enter");
  await expect(row("dates.ts")).toBeVisible();
  const files = await filesOf(app);
  expect(files.find(({ name }) => name === "dates.ts")!.parentId).toBe(files.find(({ name }) => name === "lib")!._id);

  const askToDelete = async () => {
    await row("lib").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete..." }).click();
    return page.getByRole("alertdialog", { name: 'Delete "lib" and everything in it?' });
  };
  await (await askToDelete()).getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(await names()).toEqual(["dates.ts", "lib"]);

  await (await askToDelete()).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Deleted lib")).toBeVisible();
  await expect(row("lib")).toHaveCount(0);
  expect(await names()).toEqual([]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Restored lib")).toBeVisible();
  await expect(row("lib")).toBeVisible();
  expect(await names()).toEqual(["dates.ts", "lib"]);
});
