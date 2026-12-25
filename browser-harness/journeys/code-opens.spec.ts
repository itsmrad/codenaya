import { type App, expect, test } from "../harness";

const APP = "export const App = () => null;";

/** A finished app, left on `view`, on a page that is never idle until the test says so. `asked` is whether the editor's code was fetched. */
const start = async (app: App, view: "chat" | "preview" | "editor") => {
  const { page, projectId } = app;
  await app.file("package.json", "{}");
  await app.file("App.tsx", APP);
  const tab = (await app.t.run((ctx) => ctx.db.query("files").collect())).find(({ name }) => name === "App.tsx")!._id;
  app.routes["/api/sandbox"] = () => new Response(`${JSON.stringify({ type: "ready", sandboxId: "harness", previewUrl: "http://localhost:3123/logo.svg" })}\n`);
  await page.addInitScript(([key, session]) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, session);
    const held = new Map<number, IdleRequestCallback>();
    let last = 0;
    window.requestIdleCallback = (run) => { held.set(++last, run); return last; };
    // Safari has neither, and the editor takes it that one never comes without the other.
    window.cancelIdleCallback = (id) => { held.delete(id); };
    window.addEventListener("harness-idle", () => {
      const due = [...held.values()];
      held.clear();
      due.forEach((run) => run({ didTimeout: false, timeRemaining: () => 50 }));
    });
  }, [`codenaya:ide:${projectId}`, JSON.stringify({ view, openTabs: view === "editor" ? [tab] : [], activeTabId: view === "editor" ? tab : null })]);

  const editor = { asked: false, letIn: () => {} };
  let gate: Promise<void> = Promise.resolve();
  await page.route("**/_next/static/chunks/**", async (route) => {
    const response = await route.fetch();
    if ((await response.text()).includes("cm-content")) {
      editor.asked = true;
      await gate;
    }
    await route.fulfill({ response });
  });
  return {
    editor,
    /** The editor's code takes until `letIn` to arrive. */
    slow: () => { gate = new Promise((resolve) => { editor.letIn = resolve; }); },
    code: page.getByRole("tab", { name: "Code", exact: true }),
    opening: page.getByText("Opening the editor…"),
    text: page.getByRole("textbox", { name: "Editor: App.tsx" }),
  };
};

/** Longer than the page's first rush. */
const RUSH_MS = 4_000;

test("the editor waits for a quiet moment beside the preview or the chat", async ({ app }) => {
  const { page } = app;
  const view = app.phone ? "chat" : "preview";
  const { editor, code, opening } = await start(app, view);
  await page.goto(`/projects/${app.projectId}`);
  await expect(page.getByRole("tab", { name: view, exact: false })).toHaveAttribute("aria-selected", "true");
  await expect(app.box).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(RUSH_MS);
  expect(editor.asked, "in the first rush").toBe(false);
  await page.evaluate(() => window.dispatchEvent(new Event("harness-idle")));
  await expect(opening, "ready behind the open view").toHaveCount(0);
  expect(editor.asked).toBe(true);
  await expect(code).toHaveAttribute("aria-selected", "false");
});

test("a browser without an idle callback fetches the editor by itself", async ({ app }) => {
  const { page } = app;
  const { editor } = await start(app, "chat");
  await page.addInitScript(() => Object.assign(window, { requestIdleCallback: undefined, cancelIdleCallback: undefined }));
  await page.goto(`/projects/${app.projectId}?view=preview`);
  await expect.poll(() => editor.asked, { timeout: 30_000 }).toBe(true);
});

test("reaching Code fetches the editor, and a slow one says so", async ({ app }) => {
  const { page } = app;
  const { editor, slow, code, opening, text } = await start(app, app.phone ? "chat" : "preview");
  slow();
  await page.goto(`/projects/${app.projectId}`);
  await expect(app.box).toBeVisible({ timeout: 30_000 });
  expect(editor.asked).toBe(false);
  await code.focus();
  await expect.poll(() => editor.asked).toBe(true);
  await expect(code, "only reached").toHaveAttribute("aria-selected", "false");

  await code.click();
  const file = page.getByTestId("file-explorer").getByRole("button", { name: "App.tsx", exact: true });
  await expect(file).toBeVisible();
  await expect(opening).toBeVisible();
  await app.look("editor-opening");
  // A file picked meanwhile opens once the editor is there.
  await file.click();
  editor.letIn();
  await expect(text).toHaveText(APP);
  await expect(opening).toHaveCount(0);

  // What was typed stays while another view is open.
  await text.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" // hours");
  await page.getByRole("tab", { name: "Preview" }).click();
  await expect(text).toHaveCount(0);
  await code.click();
  await expect(text).toHaveText(`${APP} // hours`);
});

test("a link straight to Code opens the file", async ({ app }) => {
  const { page } = app;
  const { text } = await start(app, "editor");
  await page.goto(`/projects/${app.projectId}`);
  await expect(text).toHaveText(APP, { timeout: 30_000 });
});

test("a file in the chat opens in Code", async ({ app }) => {
  const { page } = app;
  const { editor, text } = await start(app, app.phone ? "chat" : "preview");
  await app.message("user", "Show the hours");
  // A finished run: one that still works names its file in its title, which is no link.
  await app.message("assistant", "The hours are there.", {
    steps: [{ id: "1", kind: "tool", tool: "editFile", targets: ["App.tsx"], status: "done", startedAt: Date.now(), endedAt: Date.now() }],
  });
  await page.goto(`/projects/${app.projectId}`);
  const link = page.getByTestId("chat-panel").getByRole("button", { name: "App.tsx", exact: true });
  await expect(link).toBeVisible({ timeout: 30_000 });
  expect(editor.asked).toBe(false);
  await link.click();
  await expect(text).toHaveText(APP);
});

test("the search opens Code", async ({ app, browserName }) => {
  const { page } = app;
  const { code, opening } = await start(app, app.phone ? "chat" : "preview");
  await page.goto(`/projects/${app.projectId}`);
  await expect(app.box).toBeVisible({ timeout: 30_000 });
  await expect(async () => {
    await page.keyboard.press(browserName === "webkit" ? "Meta+k" : "Control+k");
    await expect(page.getByRole("option", { name: "Show code" })).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await page.getByRole("option", { name: "Show code" }).click();
  await expect(code).toHaveAttribute("aria-selected", "true");
  await expect(opening).toHaveCount(0);
  await expect(page.getByText("Nothing here yet")).toBeVisible();
});
