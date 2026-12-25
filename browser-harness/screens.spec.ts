import { ALICE, type App, expect, test } from "./harness";

/** The page was meant to fail, and the browser said so. */
const failedOnPurpose = ({ errors }: App) => {
  expect(errors.length).toBeGreaterThan(0);
  errors.length = 0;
};

test("the settings pages", async ({ app }) => {
  const { page } = app;
  for (const name of ["Appearance", "Workspace", "Usage", "Billing", "Account"]) {
    await page.goto(`/settings/${name.toLowerCase()}`);
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/^Loading/)).toHaveCount(0);
    await app.look(`settings-${name.toLowerCase()}`);
    await page.screenshot({ path: `${__dirname}/shots/settings-${name.toLowerCase()}-whole/${test.info().project.name}.png`, fullPage: true, animations: "disabled" });
  }
});

test("pages that are not there, and pages that fail", async ({ app }) => {
  const { page, t, projectId } = app;
  await page.goto("/nothing-here");
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible({ timeout: 30_000 });
  // The button knows the theme only once the page's own code runs.
  await expect(page.getByRole("button", { name: test.info().project.name.endsWith("dark") ? "Switch to light theme" : "Switch to dark theme" })).toBeVisible();
  if (app.phone) {
    const home = (await page.getByRole("link", { name: "Back to home" }).boundingBox())!;
    expect(home.x + home.width, "ends before the sun").toBeLessThan(342);
  }
  const model = page.getByRole("button", { name: /^Model:/ });
  await expect(model).toBeVisible({ timeout: 30_000 });
  expect((await model.boundingBox())!.width, "room for the model's name").toBeGreaterThan(100);
  await app.look("not-found");
  await page.goto("/broken");
  await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeVisible();
  await app.look("error");
  await page.goto("/settings/broken");
  await expect(page.getByText("Couldn't load this settings page.")).toBeVisible();
  await app.look("settings-error");
  await t.run((ctx) => ctx.db.delete(projectId));
  await page.goto(`/projects/${projectId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Project not found" })).toBeVisible();
  await app.look("project-not-found");
  failedOnPurpose(app);
});

test("a first app that can't be created, and a template that opens on its preview", async ({ app }) => {
  const { page, t, projectId } = app;
  await page.goto("/");
  // A phone shows the list as one line until it is pressed.
  if (app.phone) await page.getByRole("button", { name: /^Get started/ }).click({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Get started" })).toBeVisible({ timeout: 30_000 });
  await app.look("get-started");
  app.routes["/api/projects/create-with-prompt"] = () => Response.json({}, { status: 504 });
  await page.getByRole("tab", { name: "Templates" }).click();
  const template = page.getByRole("button", { name: "Use the Blog template" });
  await template.click();
  await expect(page.getByText("We didn't hear back")).toBeVisible();
  await app.look("create-refused");
  app.routes["/api/projects/create-with-prompt"] = async () => {
    await t.run((ctx) => ctx.db.insert("files", { projectId, name: "package.json", type: "file", content: "{}", updatedAt: 1 }));
    return { projectId };
  };
  await template.click();
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}\\?view=preview$`));
  await expect(page.getByRole("tab", { name: "Preview", exact: true })).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  // The start of a sandbox answers with nothing here, which is a failure to show too.
  await page.waitForTimeout(1_500);
  await app.look("template-preview");
});

test("who asks and who proves: the menu", async ({ app }) => {
  const { page, t, projectId } = app;
  await app.open();
  await page.getByRole("button", { name: "Unsupervised" }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: /^Prove it works/ })).toBeVisible();
  await app.look("menu-supervision", "[role=menu]");
  await page.getByRole("menuitemcheckbox", { name: /^Prove it works/ }).click();
  await expect(page.getByRole("button", { name: "Unsupervised, proves its work" })).toBeVisible();
  expect(await t.run(async (ctx) => (await ctx.db.get(projectId))!)).toMatchObject({ ownerId: ALICE, proof: true });
  await app.look("supervision-on");
});
