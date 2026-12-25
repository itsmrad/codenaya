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

const started = ({ posts }: App) => posts.filter(({ path }) => path === "/api/projects/create-with-prompt").map(({ body }) => body as { prompt: string; styleWorld?: { name: string } });

test("a request that names nothing: what it is for, then the style, by keyboard alone", async ({ app }) => {
  const { page, projectId } = app;
  app.routes["/api/projects/create-with-prompt"] = () => ({ projectId });
  await start(app, "make me a website");
  await expect(page.getByRole("dialog", { name: "What is it for?" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What is it for?" })).toBeFocused();
  await lookInside(app, "questions-purpose");
  await page.getByLabel("Or say it in your own words").fill("My small cafe by the sea");
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("dialog", { name: "Which of these feels like you?" });
  await expect(dialog.getByRole("heading")).toBeFocused();
  const cards = dialog.getByRole("radio");
  await expect(cards).toHaveCount(5);
  await expect(dialog.getByRole("radio", { name: "Choose for me" })).toBeChecked();
  await lookInside(app, "questions-style");

  const before = await cards.allInnerTexts();
  await dialog.getByRole("button", { name: "Show me others" }).press("Enter");
  await expect.poll(async () => (await cards.allInnerTexts()).filter((name) => before.includes(name))).toEqual(["Choose for me"]);
  await cards.first().focus();
  await page.keyboard.press("Space");
  await expect(cards.first()).toBeChecked();
  const world = (await cards.first().innerText()).trim();
  await dialog.getByLabel("Or say it in your own words").fill("but with blue");
  await lookInside(app, "questions-style-picked");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  expect(started(app)).toEqual([expect.objectContaining({
    prompt: `make me a website\n\nDecisions from setup:\n- What it is for: My small cafe by the sea\n- Style: ${world}\n- How it should feel: but with blue`,
    styleWorld: { name: world, seed: expect.any(String) },
  })]);
});

test("a named thing: the style and the one need, back and forth, and Skip", async ({ app }) => {
  const { page, projectId } = app;
  app.routes["/api/projects/create-with-prompt"] = () => ({ projectId });
  await start(app, "a habit tracker");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio").first().click();
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByRole("heading", { name: "Should it remember things" })).toBeFocused();
  await lookInside(app, "questions-need");
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByRole("radio").first()).toBeChecked();
  await dialog.getByRole("button", { name: "Skip, just build" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  expect(started(app)[0].prompt).toBe("a habit tracker");
  expect(started(app)[0]).not.toHaveProperty("styleWorld");
});

test("someone who says what it is and how it looks starts at once", async ({ app }) => {
  const { page, projectId } = app;
  app.routes["/api/projects/create-with-prompt"] = () => ({ projectId });
  await start(app, "a calm page in pink with the songs of my choir");
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  expect(started(app)).toHaveLength(1);
});
