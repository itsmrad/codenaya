import type { Id } from "../convex/_generated/dataModel";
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
  await expect(page.getByText(/^Imports only/)).toBeVisible();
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

test("the map of a project without code", async ({ app }) => {
  await app.open();
  await app.page.getByRole("tab", { name: "Map" }).click();
  await expect(app.page.getByText(/No pages or components yet/)).toBeVisible();
  await expect(app.page.getByRole("group", { name: "Show as" }), "nothing to switch yet").toHaveCount(0);
  await app.look("map-empty");
});
