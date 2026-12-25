import { api } from "../../convex/_generated/api";
import { GITHUB_NOT_LINKED } from "../../src/features/projects/constants";
import { type App, expect, KEY, test } from "../harness";

const EXPORT = "/api/github/export";
const sent = (app: App) => app.posts.filter(({ path }) => path === EXPORT).map(({ body }) => body);

test("export to GitHub: a wrong name, not connected, then done", async ({ app }) => {
  const { page, t, projectId } = app;
  const status = (value: "exporting" | "completed", repoUrl?: string) =>
    t.mutation(api.system.updateExportStatus, { internalKey: KEY, projectId, status: value, repoUrl });
  let connected = false;
  app.routes["/api/projects/security-scan"] = () => ({ findings: [] });
  app.routes[EXPORT] = () =>
    connected ? { success: true } : Response.json({ error: "GitHub account not connected.", code: GITHUB_NOT_LINKED }, { status: 400 });

  await app.open();
  await app.press("Export");
  const name = page.getByLabel("Repository name");
  const create = page.getByRole("button", { name: "Create repository" });
  await expect(name).toHaveValue("Bakery-shop");
  if (app.phone) await expect(page.getByRole("dialog"), "alone, without the menu").toHaveAccessibleName("Export");
  await app.shot("export");
  await name.fill("my shop!");
  await create.click();
  await expect(page.getByText("Only alphanumeric characters, hyphens, underscores, and dots are allowed")).toBeVisible();
  expect(sent(app)).toEqual([]);

  await name.fill("bakery");
  await create.click();
  await expect(page.getByText("GitHub account not connected", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Connect GitHub" })).toHaveAttribute("href", /^\/settings/);
  await app.look("export-not-connected");

  connected = true;
  await create.click();
  await expect(page.getByText("Export started...")).toBeVisible();
  await expect(page.getByText("GitHub account not connected", { exact: true })).toHaveCount(0);
  expect(sent(app)).toMatchObject(Array(2).fill({ projectId, repoName: "bakery", visibility: "private" }));
  await status("exporting");
  await app.refresh();
  await expect(page.getByText("Exporting to GitHub...")).toBeVisible();
  await status("completed", "https://github.com/alice/bakery");
  await app.refresh();
  await expect(page.getByText("Repository created")).toBeVisible();
  await expect(page.getByRole("link", { name: "View on GitHub" })).toHaveAttribute("href", "https://github.com/alice/bakery");
});

test("export to GitHub stops at a key in the code", async ({ app }) => {
  const { page } = app;
  app.routes["/api/projects/security-scan"] = () => ({ findings: [{ file: "src/pay.ts", line: 3, rule: "stripe", severity: "high" }] });
  await app.open();
  await app.press("Export");
  await page.getByRole("button", { name: "Create repository" }).click();
  const warning = page.getByRole("dialog", { name: "Possible security issues found" });
  await expect(warning.getByText("src/pay.ts:3")).toBeVisible();
  const goOn = warning.getByRole("button", { name: "Continue anyway" });
  await expect(goOn).toBeDisabled();
  expect(sent(app)).toEqual([]);
  await warning.getByLabel("I understand the risk and want to continue anyway").click();
  await goOn.click();
  await expect(page.getByText("Export started...")).toBeVisible();
  expect(sent(app)).toHaveLength(1);
});
