import { type App, expect, test } from "./harness";

const start = async ({ page }: App, text: string) => {
  await page.goto("/");
  await page.getByLabel("Describe what you want to build").fill(text, { timeout: 30_000 });
  await page.getByRole("button", { name: "Start", exact: true }).click();
};

/** A picture of the window, with nothing past its sides, and on a phone 44 px to touch everywhere but on its Close. */
const lookInside = async (app: App, name: string) => {
  const dialog = app.page.getByRole("dialog");
  expect(await dialog.evaluate((box) => box.scrollWidth - box.clientWidth), `${name}: wider than the window`).toBeLessThanOrEqual(0);
  if (app.phone) {
    const heights = await dialog.locator("button:not([data-slot=dialog-close]), input:not([type=radio])")
      .evaluateAll((all) => all.map((element) => [element.textContent, (element as HTMLElement).offsetHeight] as const));
    for (const [text, height] of heights) expect(height, `${name}: ${text}`).toBeGreaterThanOrEqual(44);
  }
  await app.look(name);
};

const started = ({ posts }: App) => posts.filter(({ path }) => path === "/api/projects/create-with-prompt").map(({ body }) => body as { prompt: string });
/** Nothing in what is sent names a look: the run reads it from the words. */
const LOOKS = /designKit|styleWorld/;

test("a request that names nothing: what it is for, by keyboard alone", async ({ app }) => {
  const { page, projectId } = app;
  app.routes["/api/projects/create-with-prompt"] = () => ({ projectId });
  await start(app, "make me a website");
  await expect(page.getByRole("dialog", { name: "What is it for?" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What is it for?" })).toBeFocused();
  await lookInside(app, "questions-purpose");
  await page.getByLabel("Or say it in your own words").fill("My small cafe by the sea");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  expect(started(app)).toEqual([expect.objectContaining({
    prompt: "make me a website\n\nDecisions from setup:\n- What it is for: My small cafe by the sea",
  })]);
  expect(JSON.stringify(started(app))).not.toMatch(LOOKS);
});

test("a named thing: only the one need, and Skip", async ({ app }) => {
  const { page, projectId } = app;
  app.routes["/api/projects/create-with-prompt"] = () => ({ projectId });
  await start(app, "a habit tracker");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Should it remember things" })).toBeFocused();
  await lookInside(app, "questions-need");
  await dialog.getByRole("button", { name: "Skip, just build" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  expect(started(app)[0].prompt).toBe("a habit tracker");
});

test("someone who says what it is and how it looks starts at once", async ({ app }) => {
  const { page, projectId } = app;
  app.routes["/api/projects/create-with-prompt"] = () => ({ projectId });
  await start(app, "a calm page in pink with the songs of my choir");
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  expect(started(app)).toHaveLength(1);
});

test("the New project window: a thing without a look starts at once, and sends none", async ({ app }) => {
  const { page, projectId } = app;
  app.routes["/api/projects/create-with-prompt"] = () => ({ projectId });
  await page.goto("/");
  await expect(page.getByLabel("Describe what you want to build")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Control+j");
  const dialog = page.getByRole("dialog", { name: "What do you want to build?" });
  await dialog.getByLabel("Describe what you want to build").fill("a page where my choir finds its songs");
  await app.look("new-project");
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  expect(started(app)).toHaveLength(1);
  expect(JSON.stringify(started(app))).not.toMatch(LOOKS);
});
