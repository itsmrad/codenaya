import { readdirSync } from "node:fs";
import path from "node:path";

import { expect, type Page, test as base } from "@playwright/test";
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import type { Value } from "convex/values";

import type { Doc, Id } from "../convex/_generated/dataModel";
import schema from "../convex/schema";

export const KEY = "harness-key";
export const ALICE = "user_alice";
Object.assign(process.env, { CODENAYA_CONVEX_INTERNAL_KEY: KEY, BOTS_ENABLED: "true" });

const convexDir = path.join(__dirname, "../convex");
const files = [...readdirSync(convexDir), ...readdirSync(path.join(convexDir, "_generated")).map((name) => `_generated/${name}`)];
const modules = Object.fromEntries(
  files
    .filter((name) => /\.[jt]s$/.test(name) && !/\.(test|d)\.ts$/.test(name))
    .map((name) => [`./${name}`, () => import(path.join(convexDir, name))]),
);

type NewMessage = Partial<Omit<Doc<"messages">, "_id" | "_creationTime">>;

/** A project of Alice's with one chat, in a database of its own, and the page that shows it. */
export class App {
  readonly t = convexTest(schema, modules);
  readonly alice = this.t.withIdentity({ subject: ALICE });
  readonly errors: string[] = [];
  /** Requests to `/api/*` as they came in. */
  readonly posts: { path: string; body: unknown }[] = [];
  projectId!: Id<"projects">;
  chatId!: Id<"conversations">;

  constructor(readonly page: Page, private readonly name: string) {}

  async start(theme: string) {
    const { page, t, alice } = this;
    await t.run(async (ctx) => {
      await ctx.db.insert("users", { clerkUserId: ALICE, name: "Alice Example", updatedAt: 1 });
      this.projectId = await ctx.db.insert("projects", { name: "Bakery shop", ownerId: ALICE, updatedAt: Date.now() });
      this.chatId = await ctx.db.insert("conversations", { projectId: this.projectId, title: "Opening hours", updatedAt: Date.now() });
    });
    page.on("console", (message) => {
      if (message.type() === "error") this.errors.push(message.text());
    });
    page.on("pageerror", (error) => this.errors.push(`uncaught: ${error.message}`));
    await page.exposeFunction("__convex", async (kind: "query" | "mutation" | "action", name: string, args: Record<string, Value>) => {
      try {
        const ref = makeFunctionReference<never>(name);
        return { value: await (alice[kind] as (ref: never, args: unknown) => Promise<unknown>)(ref, args) };
      } catch (error) {
        const { message, data } = error as Error & { data?: Value };
        // convex-test hands a ConvexError's data on as a string, as the server does.
        return { error: `${name}: ${message}`, data: typeof data === "string" && /^[{["]/.test(data) ? JSON.parse(data) : data };
      }
    });
    await page.addInitScript((chosen) => localStorage.setItem("theme", chosen), theme);
    // No network at all but the app itself.
    await page.route((url) => url.hostname !== "localhost", (route) =>
      route.request().url().includes("/api/storage/")
        ? route.fulfill({ path: path.join(__dirname, "../public/og.png") })
        : route.abort());
    await page.route("**/api/**", async (route) => {
      if (new URL(route.request().url()).hostname !== "localhost") return route.fallback();
      this.posts.push({ path: new URL(route.request().url()).pathname, body: route.request().postDataJSON() });
      await route.fulfill({ json: { success: true } });
    });
  }

  message(role: "user" | "assistant", content: string, more: NewMessage = {}) {
    return this.t.run((ctx) =>
      ctx.db.insert("messages", { conversationId: this.chatId, projectId: this.projectId, role, content, status: "completed", ...more }));
  }

  file(name: string, content: string) {
    return this.alice.mutation(makeFunctionReference<"mutation">("files:createFile"), { projectId: this.projectId, name, content });
  }

  /** Opens the project and waits for its chat. */
  async open() {
    await this.page.goto(`/projects/${this.projectId}`);
    if ((this.page.viewportSize()?.width ?? 0) < 768) await this.page.getByRole("tab", { name: "Chat" }).click();
    await expect(this.box).toBeVisible();
  }

  get box() {
    return this.page.getByPlaceholder("Describe a change or ask a question…");
  }

  /** Shows what the test changed in the database. */
  refresh() {
    return this.page.evaluate(() => window.__refresh());
  }

  /** A picture for the run's artifact. */
  async shot(name: string) {
    await this.page.screenshot({ path: path.join(__dirname, "shots", name, `${this.name}.png`), animations: "disabled" });
  }

  /** Nothing pushes the page sideways. */
  async expectNoSidewaysScroll() {
    expect(await this.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
}

export const test = base.extend<{ app: App }>({
  app: async ({ page, colorScheme }, provide, info) => {
    const app = new App(page, info.project.name);
    await app.start(colorScheme ?? "light");
    await provide(app);
    expect(app.errors, "console errors").toEqual([]);
  },
});
export { expect };
