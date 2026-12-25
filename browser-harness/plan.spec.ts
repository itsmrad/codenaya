import { type App, expect, test } from "./harness";

const LONG = "Regular orders for restaurants and cafes";
const PLAN = {
  pages: [
    { name: "Today", about: "See the orders to bake and hand over" },
    { name: LONG, about: "A restaurant sets what it wants on each day of the week, how many of each bread, and who picks it up at which door" },
    { name: "Breads", about: "Change prices and what is sold out" },
  ],
  data: [
    { name: "Orders", about: "Who, what, which day, paid or not" },
    { name: "Breads", about: "Name, price, picture" },
  ],
};

/** The dashboard with a first message in its box. */
const write = async ({ page }: App, text: string) => {
  await page.goto("/");
  await page.getByLabel("Describe what you want to build").fill(text, { timeout: 30_000 });
};

/** A picture of the window, with nothing in it past its sides, and on a phone 44 px to touch at its end. */
const lookInside = async (app: App, name: string) => {
  const over = await app.page.getByRole("dialog").evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth);
  expect(over, `${name}: wider than the window`).toBeLessThanOrEqual(0);
  const buttons = app.page.getByRole("dialog").locator("[data-slot=dialog-footer] [data-slot=button]");
  const heights = await buttons.evaluateAll((all) => all.map((button) => (button as HTMLElement).offsetHeight));
  if (app.page.viewportSize()!.width < 640) for (const height of heights) expect(height, `${name}: a footer button`).toBeGreaterThanOrEqual(44);
  await app.look(name);
};

const started = ({ posts }: App) => posts.filter(({ path }) => path === "/api/projects/create-with-prompt");

test("the questions, the plan of the pages, and the plan again after Esc", async ({ app }) => {
  const { page, projectId } = app;
  let answer = () => {};
  const asked = new Promise<void>((resolve) => { answer = resolve; });
  app.routes["/api/blueprint"] = async () => { await asked; return PLAN; };
  app.routes["/api/projects/create-with-prompt"] = () => ({ projectId });
  await write(app, "Orders for my bakery");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Which of these feels like you?" })).toBeVisible();
  await expect(dialog.getByRole("radio")).toHaveCount(5);
  await lookInside(app, "plan-questions");

  await dialog.getByRole("button", { name: "Plan pages first" }).click();
  await expect(dialog.getByText("Drafting your plan")).toBeVisible();
  await lookInside(app, "plan-drafting");
  answer();
  await expect(dialog.getByLabel("Page 1: name")).toBeFocused();
  await expect(dialog.getByLabel("Page 2: name")).toHaveValue(LONG);
  await lookInside(app, "plan-rows");
  await dialog.getByRole("button", { name: "Build this" }).scrollIntoViewIfNeeded();
  await lookInside(app, "plan-rows-end");

  await dialog.getByRole("button", { name: "Add a page" }).click();
  await expect(dialog.getByLabel("Page 4: name")).toBeFocused();
  await page.keyboard.type("Holidays");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Describe what you want to build")).toHaveValue("Orders for my bakery");
  expect(started(app), "closing the plan builds nothing").toEqual([]);

  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Start building" })).toHaveCount(0);
  await lookInside(app, "plan-questions-again");
  await dialog.getByRole("button", { name: "Back to the plan" }).click();
  await expect(dialog.getByLabel("Page 4: name")).toHaveValue("Holidays");
  await dialog.getByRole("button", { name: "Draft again" }).click();
  await expect(page.getByRole("alertdialog", { name: "Replace your changes?" })).toBeVisible();
  await app.look("plan-replace");
  await page.getByRole("button", { name: "Keep my changes" }).click();
  await dialog.getByRole("button", { name: "Build this" }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  expect(started(app)).toHaveLength(1);
  const { prompt } = started(app)[0].body as { prompt: string };
  expect(prompt).toContain(LONG);
  expect(prompt).toContain("Holidays");
});

test("the plan from Plan mode, and a draft that fails", async ({ app }) => {
  const { page } = app;
  app.routes["/api/blueprint"] = () => Response.json({}, { status: 503 });
  await write(app, "Orders for my bakery");
  await page.getByRole("radio", { name: "Ask / Plan" }).click();
  const plan = page.getByRole("button", { name: "Plan pages first" });
  const text = plan.locator("span");
  await expect(plan).toBeEnabled();
  expect(await text.evaluate((span) => span.scrollWidth - span.clientWidth), "the button's words are cut").toBeLessThanOrEqual(0);
  await app.look("plan-mode");
  await plan.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Couldn't draft a plan. Try again, or fill it in yourself.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Build this" })).toBeDisabled();
  await lookInside(app, "plan-failed");
  app.routes["/api/blueprint"] = () => PLAN;
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog.getByLabel("Page 2: name")).toHaveValue(LONG);
});
