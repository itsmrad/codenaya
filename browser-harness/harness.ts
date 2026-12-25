import { readdirSync } from "node:fs";
import path from "node:path";

import AxeBuilder from "@axe-core/playwright";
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

/** Marks a refusal the test asked for, which is no error of the page's. */
const CHOSEN = "x-harness-answer";

type NewMessage = Partial<Omit<Doc<"messages">, "_id" | "_creationTime">>;

/** A project of Alice's with one chat, in a database of its own, and the page that shows it. */
export class App {
  readonly t = convexTest(schema, modules);
  readonly alice = this.t.withIdentity({ subject: ALICE });
  /** Who the database takes the browser for. A test can let another person go on in the same database. */
  visitor = this.alice;
  readonly errors: string[] = [];
  /** Requests to `/api/*` as they came in. */
  readonly posts: { path: string; body: unknown }[] = [];
  /** What `/api/*` does and answers, by path: JSON, or a `Response` to refuse. Anything else succeeds and does nothing. */
  readonly routes: Record<string, (body: never) => unknown> = {};
  projectId!: Id<"projects">;
  chatId!: Id<"conversations">;

  constructor(readonly page: Page, private readonly name: string) {}

  async start(theme: string) {
    const { page, t } = this;
    await t.run(async (ctx) => {
      await ctx.db.insert("users", { clerkUserId: ALICE, name: "Alice Example", updatedAt: 1 });
      this.projectId = await ctx.db.insert("projects", { name: "Bakery shop", ownerId: ALICE, updatedAt: Date.now() });
      this.chatId = await ctx.db.insert("conversations", { projectId: this.projectId, title: "Opening hours", updatedAt: Date.now() });
    });
    page.on("console", (message) => {
      // The address of a failed request is in the response below.
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) this.errors.push(message.text());
    });
    page.on("response", (response) => {
      // Links to pages that are not in the harness are looked up ahead.
      if (response.status() >= 400 && !response.url().includes("_rsc=") && !response.headers()[CHOSEN]) this.errors.push(`${response.status()} ${response.url()}`);
    });
    // WebKit reports a link looked up ahead as an error when the test leaves the page before the answer.
    const leftBehind = /^\/localhost:3123\/\S*[?&]_rsc=\S+ due to access control checks\.$/;
    // The browser tells of a size change one frame later, which breaks nothing on the page.
    const toldLater = "ResizeObserver loop completed with undelivered notifications.";
    page.on("pageerror", ({ message }) => {
      if (message !== toldLater && !(this.name.startsWith("webkit-") && leftBehind.test(message))) this.errors.push(`uncaught: ${message}`);
    });
    await page.exposeFunction("__convex", async (kind: "query" | "mutation" | "action", name: string, args: Record<string, Value>) => {
      try {
        const run = this.visitor[kind] as (ref: unknown, args: unknown) => Promise<unknown>;
        return { value: await run(makeFunctionReference(name), args) };
      } catch (error) {
        const { message, data } = error as Error & { data?: Value };
        // convex-test hands a ConvexError's data on as a string, as the server does.
        return { error: `${name}: ${message}`, data: typeof data === "string" && /^[{["]/.test(data) ? JSON.parse(data) : data };
      }
    });
    await page.addInitScript((chosen) => {
      localStorage.setItem("theme", chosen);
      // The public pages keep a choice of their own.
      localStorage.setItem("codenaya-landing-theme", chosen);
    }, theme);
    // No network at all but the app itself. WebKit also asks here for a picked picture (`blob:`).
    await page.route((url) => url.hostname !== "localhost" && url.protocol !== "blob:", (route) =>
      route.request().url().includes("/api/storage/")
        ? route.fulfill({ path: path.join(__dirname, "../public/og.png") })
        : route.abort());
    await page.route("**/_vercel/**", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
    await page.route("**/api/**", async (route) => {
      if (new URL(route.request().url()).hostname !== "localhost") return route.fallback();
      const { pathname } = new URL(route.request().url());
      const body = route.request().postDataJSON() as never;
      this.posts.push({ path: pathname, body });
      const answer = await this.routes[pathname]?.(body);
      if (!(answer instanceof Response)) return route.fulfill({ json: answer ?? { success: true } });
      await route.fulfill({ status: answer.status, headers: { [CHOSEN]: "1" }, contentType: "application/json", body: await answer.text() });
    });
  }

  message(role: "user" | "assistant", content: string, more: NewMessage = {}) {
    return this.t.run((ctx) =>
      ctx.db.insert("messages", { conversationId: this.chatId, projectId: this.projectId, role, content, status: "completed", ...more }));
  }

  file(name: string, content: string) {
    return this.alice.mutation(makeFunctionReference<"mutation">("files:createFile"), { projectId: this.projectId, name, content });
  }

  /** An uploaded picture. convex-test keeps no content type, which the real storage does. */
  picture(content: string) {
    return this.t.run(async (ctx) => {
      const id = await ctx.storage.store(new Blob([content]));
      await ctx.db.patch(id as unknown as Id<"projects">, { contentType: "image/png" } as never);
      return id;
    });
  }

  skill(name: string, description: string) {
    return this.alice.mutation(makeFunctionReference<"mutation">("skills:create"), { projectId: this.projectId, name, description, body: "Do it." });
  }

  /** Opens the project and waits for its chat. */
  async open() {
    await this.page.goto(`/projects/${this.projectId}`);
    if (this.chatIsTab) await this.page.getByRole("tab", { name: "Chat" }).click();
    await expect(this.box).toBeVisible({ timeout: 30_000 });
  }

  get box() {
    return this.page.getByPlaceholder("Describe a change or ask a question…");
  }

  /** Shows what the test changed in the database. */
  refresh() {
    return this.page.evaluate(() => window.__refresh());
  }

  get phone() {
    return this.page.viewportSize()!.width < 768;
  }

  /** Phones and tablets show the chat in place of the app, not beside it. */
  get chatIsTab() {
    return this.page.viewportSize()!.width < 1024;
  }

  /** A control of the chat's or the project's top bar, which a phone keeps in the project menu. */
  async press(name: string) {
    if (this.phone) await this.page.getByRole("button", { name: "More actions" }).click();
    await this.page.getByRole("button", { name, exact: true }).click();
  }

  /** Checks names, labels and contrast of what is on the screen, and takes a picture for the run's artifact. */
  async look(name: string, within = "body") {
    await this.shot(name);
    await this.expectNoSidewaysScroll();
    if (await this.box.isVisible()) await this.expectSendInside();
    // The rules read the page, not the engine, so one browser is enough.
    if (this.page.context().browser()?.browserType().name() !== "chromium") return;
    const still = await this.settle();
    const { violations } = await new AxeBuilder({ page: this.page }).include(within).withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      // Radix names the content of a closed fold, which is only there once it is open.
      .disableRules(["aria-valid-attr-value"]).analyze();
    await still.evaluate((style) => (style as Element).remove());
    expect.soft(violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target, failureSummary }) => `${target.join(" ")} ${failureSummary}`).join("; ")}`), `${name}: accessibility`).toEqual([]);
  }

  /** Waits until nothing fades or moves any more, but not for a spinner, and lets nothing start to fade until the style it returns is gone. */
  private async settle() {
    await this.page.waitForFunction(() =>
      document.getAnimations().every(({ playState, effect }) => playState !== "running" || effect?.getComputedTiming().endTime === Infinity),
    undefined, { timeout: 3_000 }).catch((error: Error) => {
      // Something still moves: the check says what is wrong with it.
      if (error.name !== "TimeoutError") throw error;
    });
    // A toast that leaves during the check is gone at once, never half see-through.
    return this.page.addStyleTag({ content: "*, ::before, ::after { transition: none !important }" });
  }

  /** The message box's row of buttons ends inside the box. */
  async expectSendInside() {
    const over = await this.page.locator(".chat-composer [data-slot=input-group]").evaluate((box) => {
      const edge = box.getBoundingClientRect().right;
      return Math.max(...[...box.querySelectorAll("button")].map((button) => button.getBoundingClientRect().right - edge));
    });
    expect(over, "a button past the edge of the box").toBeLessThanOrEqual(0);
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
