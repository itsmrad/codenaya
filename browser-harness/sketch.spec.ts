import { api } from "../convex/_generated/api";
import { type App, expect, KEY, test } from "./harness";

const MODEL = { modelId: "gpt-5.6-luna", label: "GPT-5.6 Luna" };
const STARTER_PAGE = 'export default function App() { return <h1 className="text-2xl font-semibold tracking-tight">App</h1>; }';

/** Colours of the design kits, as `generate-sketch.ts` puts them in. */
const SKETCHES = {
  site: {
    name: "Bakkerij De Molen", layout: "site", font: "serif", background: "#FBF6EC", surface: "#FFFFFF", text: "#1D1A16", accent: "#CF3A08",
    menu: ["Home", "Bread", "Our mill", "Visit"], headline: "Bread from our own mill, every morning from seven",
    intro: "Order today and pick up a warm loaf tomorrow, or come by for coffee.", action: "Order bread",
    sections: [
      { title: "Bread of the day", items: [{ title: "Rye with caraway", text: "Dark, sour and good for four days" }, { title: "White tin loaf", text: "Soft, for sandwiches" }, { title: "Walnut bread", text: "Weekends only" }] },
      { title: "Visit us", items: [{ title: "Opening hours", text: "Tuesday to Saturday, 7 to 17" }, { title: "The mill", text: "Tours on the first Sunday of the month" }] },
    ],
  },
  dashboard: {
    name: "Practice planner", layout: "dashboard", font: "sans", background: "#F5F6EF", surface: "#FFFFFF", text: "#141611", accent: "#141611",
    menu: ["Today", "Appointments", "Patients", "Invoices", "Settings"], headline: "Nine appointments today, two still to confirm",
    intro: "Everything the front desk needs before the first patient arrives.", action: "New appointment",
    sections: [
      { title: "This week", items: [{ title: "Appointments", text: "42 planned" }, { title: "Waiting for confirmation", text: "7 people, the oldest since Monday morning" }, { title: "Open invoices", text: "12" }, { title: "Free slots", text: "5" }] },
      { title: "Next up", items: [{ title: "Example patient", text: "9:15, check-up in room 2" }, { title: "Example patient", text: "9:45, first visit, needs an intake form" }] },
    ],
  },
  list: {
    name: "Leaf", layout: "list", font: "rounded", background: "#0B0C0A", surface: "#171915", text: "#F3F5EE", accent: "#C9F23C",
    menu: ["Plants", "Calendar"], headline: "Three plants are thirsty", intro: "Water them today and the rest can wait until Friday.", action: "Add plant",
    sections: [
      { title: "Today", items: [{ title: "Fern in the kitchen", text: "A cup of water, and turn it to the light" }, { title: "Basil", text: "Every day while it is hot" }, { title: "Monstera", text: "Half a litre" }] },
      { title: "Later this week", items: [{ title: "Cactus", text: "Friday, only a little" }] },
    ],
  },
  shop: {
    name: "Second Spin", layout: "shop", font: "sans", background: "#FFF4EE", surface: "#FFFFFF", text: "#2B0E14", accent: "#FFB02E",
    menu: ["New in", "Records", "Players", "Sell yours"], headline: "Used records, checked by ear", intro: "Every record is played once before it goes on the shelf.", action: "See what is new",
    sections: [
      { title: "New this week", items: [{ title: "Example record", text: "Jazz, 1964, very good" }, { title: "Example record with a rather long title", text: "Soul, 1971, sleeve with a small tear at the back" }, { title: "Example single", text: "Pop, 1983" }, { title: "Example box", text: "Classical, 5 records" }] },
      { title: "How it works", items: [{ title: "We listen", text: "Side A and side B" }, { title: "You choose", text: "Send it back within 30 days" }] },
    ],
  },
} as const;

const APP_URL = "http://localhost:3123/made-app";
const MADE_APP = `<!doctype html><html lang="en"><title>Bakkerij De Molen</title><body style="margin:0;font:16px sans-serif">
<header style="display:flex;gap:16px;padding:6px 12px;background:#cf3a08;color:#fff"><b>Bakkerij De Molen</b> Bread Visit</header><h1 style="padding:12px">Fresh every morning</h1></body></html>`;

/** A new project whose first build runs, with its preview on screen. The sandbox answers when `ready` does. */
const firstBuild = async (app: App, layout: keyof typeof SKETCHES | null, ready: Promise<void>) => {
  const { page, t, projectId } = app;
  app.routes["/api/sandbox"] = async () => {
    await ready;
    return new Response(`${JSON.stringify({ type: "ready", sandboxId: "sbx_1", previewUrl: APP_URL })}\n`);
  };
  await page.route(APP_URL, (route) => route.fulfill({ contentType: "text/html", body: MADE_APP }));
  await t.run((ctx) => ctx.db.patch("projects", projectId, { firstBuildPending: true }));
  await app.file("package.json", "{}");
  const pageId = await app.file("App.tsx", STARTER_PAGE);
  await app.message("user", "Build it");
  const messageId = await app.message("assistant", "", { status: "processing", runModel: MODEL });
  const now = Date.now();
  await t.mutation(api.system.upsertMessageSteps, {
    internalKey: KEY, messageId,
    steps: [{ id: "w", kind: "tool", tool: "writeFiles", targets: ["src/pages/home.tsx"], status: "running", startedAt: now }],
  });
  if (layout) {
    const content = structuredClone(SKETCHES[layout]) as never;
    await t.run((ctx) => ctx.db.insert("sketches", { ownerId: "user_alice", projectId, content }));
  }
  await page.goto(`/projects/${projectId}`);
  if (app.phone) await page.getByRole("tab", { name: "Preview" }).click({ timeout: 30_000 });
  await expect(page.getByRole("status", { name: "Agents at work" })).toBeVisible({ timeout: 30_000 });
  return { pageId, messageId };
};
const bar = (app: App) => app.page.getByText("Sketch, not your app yet. Codenaya is building the real one.");

for (const layout of Object.keys(SKETCHES) as (keyof typeof SKETCHES)[]) {
  test(`the sketch of a ${layout}`, async ({ app }) => {
    await firstBuild(app, layout, new Promise(() => {}));
    await expect(bar(app)).toBeVisible();
    await expect(app.page.getByText(SKETCHES[layout].headline)).toBeVisible();
    await app.look(`sketch-${layout}`);
  });
}

test("a sketch lies over the build card until the app shows", async ({ app }) => {
  let start = () => {};
  const { pageId, messageId } = await firstBuild(app, "site", new Promise((resolve) => { start = resolve; }));
  await expect(bar(app)).toBeVisible();

  // Running, but still with the starter's empty page: nothing of the user's to show.
  start();
  await expect(app.page.locator('iframe[title="Preview"]')).toBeAttached();
  await expect(bar(app)).toBeVisible();

  // The agent's first page.
  await app.t.mutation(api.system.updateFile, { internalKey: KEY, projectId: app.projectId, fileId: pageId, content: "<h1>Bakkerij De Molen</h1>" });
  await app.refresh();
  await expect(bar(app)).toHaveCount(0);
  await expect(app.page.getByRole("status", { name: "Agents at work" })).toHaveCount(0);
  const frame = app.page.locator('iframe[title="Preview"]');
  const stillBuilding = app.page.getByRole("status", { name: "Still building" });
  await expect(app.page.frameLocator('iframe[title="Preview"]').getByText("Fresh every morning")).toBeVisible();
  await expect(stillBuilding).toBeVisible();
  await app.shot("sketch-gone");

  // The bar covers nothing of the app, and the app stays in its place when the bar goes.
  const during = (await frame.boundingBox())!;
  expect(during.y + during.height).toBeLessThanOrEqual((await stillBuilding.boundingBox())!.y);
  await app.t.mutation(api.system.updateMessageStatus, { internalKey: KEY, messageId, status: "completed" });
  await app.refresh();
  await expect(stillBuilding).toHaveCount(0);
  await expect.poll(async () => (await frame.boundingBox())?.height ?? 0).toBeGreaterThan(during.height);
  expect((await frame.boundingBox())!.y).toBe(during.y);
  await app.shot("first-build-done");
});

test("a first build without a sketch keeps the usual card", async ({ app }) => {
  await firstBuild(app, null, new Promise(() => {}));
  await expect(bar(app)).toHaveCount(0);
  await app.shot("sketch-none");
});
