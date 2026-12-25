import type { Id } from "../convex/_generated/dataModel";
import { injectPreviewBridge } from "../src/features/sandbox-preview/utils/preview-bridge";
import { type App, expect, test } from "./harness";

/** Puts files into the project, with the folders they need. */
const seed = (app: App, files: Record<string, string>) =>
  app.t.run(async (ctx) => {
    const folders = new Map<string, Id<"files">>();
    for (const [path, content] of Object.entries(files)) {
      const names = path.split("/");
      let parentId: Id<"files"> | undefined;
      for (const [i, name] of names.slice(0, -1).entries()) {
        const at = names.slice(0, i + 1).join("/");
        const known = folders.get(at);
        parentId = known ?? (await ctx.db.insert("files", { projectId: app.projectId, name, type: "folder", parentId, updatedAt: 1 }));
        folders.set(at, parentId);
      }
      const fileId = await ctx.db.insert("files", { projectId: app.projectId, name: names.at(-1)!, type: "file", parentId, updatedAt: 1 });
      await ctx.db.insert("fileContents", { fileId, projectId: app.projectId, content });
    }
  });

const SHOP = {
  "package.json": "{}",
  "src/main.tsx": 'import App from "./App";',
  "src/App.tsx": 'import Home from "./pages/Home";\nimport Orders from "./pages/Orders";\nimport { Header } from "@/components/Header";',
  "src/pages/Home.tsx": 'import { Hours } from "../components/OpeningHours";\nimport bread from "../data/bread.json";',
  "src/pages/Orders.tsx": 'import { OrderForm } from "../components/OrderForm";',
  "src/components/Header.tsx": 'import { cn } from "../lib/utils";',
  "src/components/OpeningHours.tsx": 'import { cn } from "../lib/utils";',
  "src/components/OrderForm.tsx": 'import { Button } from "./ui/button";\nimport { sendOrder } from "../lib/orders";',
  "src/components/ui/button.tsx": 'import { cn } from "../../lib/utils";',
  "src/data/bread.json": "[]",
  "src/lib/orders.ts": "export {};",
  "src/lib/utils.ts": "export {};",
};

test("the map of an app, its list and a run", async ({ app }) => {
  const { page } = app;
  await seed(app, SHOP);
  await app.message("user", "Make the order form shorter");
  await app.open();
  await page.getByRole("tab", { name: "Map" }).click();
  const form = page.getByRole("button", { name: /^OrderForm\.tsx/ });
  await expect(form).toHaveAccessibleName(/Imports 2, used by 1/);
  await expect(page.getByText(/^A line joins a file/)).toBeVisible();
  await app.look("map");
  await form.focus();
  await app.look("map-focus");
  await page.getByRole("radio", { name: "List" }).click();
  await expect(page.getByText("Imports button.tsx, orders.ts")).toBeVisible();
  await app.look("map-list");
  await page.getByRole("radio", { name: "Map" }).click();

  await app.message("assistant", "", {
    status: "processing", runModel: { modelId: "gpt-5.6-luna", label: "GPT-5.6 Luna" },
    steps: [
      { id: "1", kind: "tool", tool: "editFile", targets: ["src/pages/Orders.tsx"], status: "done", startedAt: Date.now(), endedAt: Date.now() },
      { id: "2", kind: "tool", tool: "readFiles", targets: ["src/lib/orders.ts"], status: "running", startedAt: Date.now() },
      { id: "3", kind: "tool", tool: "editFile", targets: ["src/components/OrderForm.tsx"], status: "running", startedAt: Date.now() },
    ],
  });
  await app.refresh();
  await expect(form.getByRole("img", { name: "Writing" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Orders\.tsx/ }).getByRole("img", { name: "Changed" })).toBeVisible();
  await app.look("map-run");

  // By keyboard into the code.
  await form.press("Enter");
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: /OrderForm\.tsx/ }).first()).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Editor: OrderForm.tsx" })).toBeVisible();

  // From a file to the message that changed it.
  await page.getByRole("tab", { name: "Map" }).click();
  await page.getByRole("button", { name: "Where Orders.tsx came from" }).click();
  const origin = page.getByRole("dialog", { name: "Where Orders.tsx came from" });
  await expect(origin.getByText("Last changed by")).toBeVisible();
  await app.look("map-origin");
  await origin.getByRole("button", { name: "Make the order form shorter" }).last().click();
  await expect(origin).toHaveCount(0);
  await expect(page.locator("[data-message-id]", { hasText: "Make the order form shorter" })).toBeInViewport();
});

test("a large app keeps its large folders closed", async ({ app }) => {
  const { page } = app;
  await seed(app, {
    ...SHOP,
    ...Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`src/components/icons/Icon${i}.tsx`, 'import { cn } from "../../lib/utils";'])),
  });
  await app.open();
  await page.getByRole("tab", { name: "Map" }).click();
  const icons = page.getByRole("button", { name: /^icons 70 files/ });
  await expect(icons).toHaveAttribute("aria-expanded", "false");
  await expect(icons).toHaveAccessibleName(/Imports 1, used by 0/);
  await app.look("map-large");
  await icons.press("Enter");
  await expect(icons).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: /^Icon0\.tsx/ })).toBeVisible();
  await app.look("map-large-open");
});

/** Far above the goal of 1 s on a normal computer: CI's are slow, and four tests run at once. */
const SLOWEST_MS = 10_000;

test("a project of 150 files is drawn in time", async ({ app }) => {
  const { page } = app;
  const code = "export const row = (id: string) => ({ id, label: `Row ${id}` });\n".repeat(30);
  const areas = ["orders", "menu", "account", "team", "reports", "shared"];
  const files: Record<string, string> = {
    "src/main.tsx": 'import App from "./App";',
    "src/App.tsx": Array.from({ length: 24 }, (_, i) => `import Page${i} from "./pages/Page${i}";`).join("\n"),
  };
  for (let i = 0; i < 24; i++) files[`src/pages/Page${i}.tsx`] = `${areas.map((area) => `import "../components/${area}/Part${i % 16}";`).join("\n")}\n${code}`;
  for (const area of areas) for (let i = 0; i < 16; i++) files[`src/components/${area}/Part${i}.tsx`] = `import "@/lib/tool${i}";\nimport "@/lib/tool${i + 1}";\n${code}`;
  for (let i = 0; i < 28; i++) files[`src/lib/tool${i}.ts`] = code;
  expect(Object.keys(files)).toHaveLength(150);
  await seed(app, files);
  await app.open();

  // Timed in the page, so the test's own steps do not count. The files come from the harness's database.
  const opened = await page.evaluate(async () => {
    const start = performance.now();
    const until = async (done: () => boolean) => {
      while (!done()) await new Promise(requestAnimationFrame);
      // Drawn: the frame after it is there.
      await new Promise(requestAnimationFrame);
      return Math.round(performance.now() - start);
    };
    [...document.querySelectorAll<HTMLElement>("[role=tab]")].find(({ textContent }) => textContent?.trim() === "Map")!.click();
    const boxes = await until(() => document.querySelector("section[aria-label=Pages] li") !== null);
    return { boxes, lines: await until(() => document.querySelector("svg > g > g > circle") !== null) };
  });
  await app.look("map-150");
  const allOpen = await page.evaluate(async () => {
    const start = performance.now();
    for (const folder of document.querySelectorAll<HTMLElement>("section li button[title][aria-expanded=false]:not([aria-label])")) folder.click();
    while (document.querySelectorAll("section li button[title]:not([aria-expanded], [aria-label])").length < 150) await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    return Math.round(performance.now() - start);
  });
  await app.shot("map-150-open");
  console.log(`Map of 150 files: boxes ${opened.boxes} ms, lines ${opened.lines} ms, every folder opened ${allOpen} ms (${test.info().project.name})`);
  expect(Math.max(opened.lines, allOpen)).toBeLessThan(SLOWEST_MS);
});

test("the map of a project without code", async ({ app }) => {
  await app.open();
  await app.page.getByRole("tab", { name: "Map" }).click();
  await expect(app.page.getByText(/No pages or components yet/)).toBeVisible();
  await expect(app.page.getByRole("group", { name: "Show as" }), "nothing to switch yet").toHaveCount(0);
  await app.look("map-empty");
});

test("the files of an element picked in the preview", async ({ app }) => {
  const { page } = app;
  await seed(app, SHOP);
  app.routes["/api/sandbox"] = () =>
    new Response(`${JSON.stringify({ type: "ready", sandboxId: "harness", previewUrl: "https://preview.test/" })}\n`);
  // The real bridge, on a page with what development React leaves on an element (scripts/check-element-source.ts has the real app).
  await page.route("https://preview.test/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: injectPreviewBridge(`<!doctype html><html lang="en"><head><title>Bakery</title></head><body>
        <h1 style="margin-top:4rem">Order bread</h1><button>Send order</button>
        <script>
          const madeIn = (path, owner) => ({ _debugStack: { stack: "Error\\n at X (" + location.origin + path + ":1:1)" }, _debugOwner: owner });
          document.querySelector("button").__reactFiber$x = madeIn("/src/components/ui/button.tsx", madeIn("/src/components/OrderForm.tsx"));
        </script></body></html>`),
    }));
  await app.open();
  await page.getByRole("tab", { name: "Preview" }).click();
  const preview = page.frameLocator("iframe[title=Preview]");
  const send = preview.getByRole("button", { name: "Send order" });
  await expect(send).toBeVisible({ timeout: 30_000 });
  const before = await send.boundingBox();
  const line = page.getByRole("group", { name: "Files of the selected element" });
  await expect(line).toHaveCount(0);

  await page.getByRole("button", { name: "Select element" }).click();
  // The page hears of it a moment later, and then outlines what is under the mouse.
  await expect(async () => {
    await page.mouse.move(0, 0);
    await send.hover();
    await expect(preview.getByText("button", { exact: true })).toBeVisible({ timeout: 500 });
  }).toPass();
  await send.click();
  // A phone or tablet goes on to the chat, with the element in the message.
  if (app.chatIsTab) await page.getByRole("tab", { name: "Preview" }).click();
  await expect(line).toContainText(/Made in.button\.tsx.*used in.OrderForm\.tsx/);
  expect(await send.boundingBox()).toEqual(before);
  await app.look("element-origin");

  await line.getByRole("button", { name: "Where OrderForm.tsx came from" }).click();
  await expect(page.getByRole("dialog", { name: "Where OrderForm.tsx came from" }).getByText("Created by")).toBeVisible();
  await app.look("element-origin-card");
  await page.keyboard.press("Escape");
  await line.getByRole("button", { name: "Open OrderForm.tsx in Code" }).click();
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("textbox", { name: "Editor: OrderForm.tsx" })).toBeVisible();

  // Without the element in the message there is nothing to explain.
  if (app.chatIsTab) await page.getByRole("tab", { name: "Chat" }).click();
  await page.getByRole("button", { name: /^Remove <button>/ }).click();
  await page.getByRole("tab", { name: "Preview" }).click();
  await expect(line).toHaveCount(0);
});
