import type { Locator } from "@playwright/test";

import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { type App, expect, KEY, test } from "../harness";

/** A run's helpers: links in the chat, and a window for each in the chat's place. */

const internalKey = KEY;
const worker = (taskId: string, title: string, path: string) => ({
  taskId, title, role: "worker" as const, brief: `Build the ${title.toLowerCase()} for the bakery. Keep it calm, and use the colors of the rest.`,
  ownedPaths: [path], modelId: "claude-haiku-5-5", model: "Haiku 5.5",
});
const write = (path: string, status: "done" | "running" = "done") => ({
  id: `write-${path}`, kind: "tool" as const, tool: "writeFiles", targets: [path], status, startedAt: Date.now(), endedAt: status === "done" ? Date.now() : undefined,
});

/** A running swarm whose main agent waits: a lead with two workers, one that is done, one that failed and one that still works. */
const seed = async (app: App) => {
  const { t, projectId } = app;
  for (let index = 1; index <= 8; index++) {
    await app.message("user", `Earlier question ${index}`);
    await app.message("assistant", `Earlier answer ${index}. ${"The shop opens at eight and closes at six. ".repeat(4)}`);
  }
  await app.message("user", "Build the bakery's site with a menu, a map and a footer");
  const messageId = await app.message("assistant", "", { status: "processing", mode: "swarm" });
  const steps = (added: unknown[]) => t.mutation(api.system.upsertMessageSteps, { internalKey, messageId, steps: added as never });
  await steps([write("src/theme.css"), {
    id: "delegate", kind: "tool", tool: "delegateTasks", targets: ["Footer", "Page sections", "Menu", "Map"], status: "done", startedAt: Date.now(), endedAt: Date.now(),
  }, {
    id: "words-final-2", kind: "thinking", words: true, text: "I started four helpers. Ask me anything meanwhile.", status: "done", startedAt: Date.now() + 5,
  }]);
  const create = (tasks: (Omit<ReturnType<typeof worker>, "role"> & { role: "worker" | "sub-orchestrator"; parentTaskId?: string })[]) =>
    t.mutation(api.agentTasks.createTasks, { internalKey, messageId, projectId, byok: true, tasks });
  const start = (agentTaskId: Id<"agentTasks">) => t.mutation(api.agentTasks.startTask, { internalKey, agentTaskId, parentMessageId: messageId, projectId });
  const work = (agentTaskId: Id<"agentTasks">, ...added: ReturnType<typeof write>[]) => t.mutation(api.agentTasks.upsertTaskSteps, { internalKey, agentTaskId, steps: added });
  const finish = (agentTaskId: Id<"agentTasks">, end: { status: "done" | "error"; summary?: string; error?: string; selfCheck?: string }) =>
    t.mutation(api.agentTasks.finishTask, { internalKey, agentTaskId, ...end });

  const [footer, sections, menu, map] = await create([
    worker("footer", "Footer", "src/footer.tsx"), { ...worker("sections", "Page sections", "src/sections"), role: "sub-orchestrator" },
    worker("menu", "Menu", "src/menu.tsx"), worker("map", "Map", "src/map.tsx"),
  ]);
  for (const id of [sections, menu, map, footer]) await start(id);
  const [hero, prices] = await create([
    { ...worker("sections/hero", "Hero section", "src/sections/hero.tsx"), parentTaskId: "sections" },
    { ...worker("sections/prices", "Price table", "src/sections/prices.tsx"), parentTaskId: "sections" },
  ]);
  await start(hero);
  await work(sections, write("src/sections/index.tsx"));
  await work(hero, write("src/sections/hero.tsx", "running"));
  await work(menu, write("src/menu.tsx"));
  await finish(menu, { status: "done", summary: "The menu is on its own page, with **bread**, cakes and coffee.\n\n- Prices are in euros\n- Each group has a picture", selfCheck: "scoped-ok" });
  await work(map, write("src/map.tsx"));
  await finish(map, { status: "error", error: "The map needs a key that this project does not have." });
  await work(footer, write("src/footer.tsx", "running"));
  return { messageId, menu, map, footer, hero, prices, steps, work, finish };
};

const line = (app: App, title: string) => app.page.getByRole("button", { name: new RegExp(`^Open ${title}, `) });
/** What became of a helper, said below the lines above. */
const ended = (app: App, words: string) => app.page.getByRole("button", { name: words, exact: true });
const windowOf = (app: App, title: string) => app.page.getByRole("region", { name: title, exact: true });
const transcript = (app: App) => app.page.getByRole("log").first();
/** Where a chat is scrolled to, and how far that is from its end. */
const scrolled = (log: Locator) => log.evaluate((element) => {
  const scroller = [element, ...element.querySelectorAll("*")].find((candidate) => candidate.scrollHeight > candidate.clientHeight + 1 && getComputedStyle(candidate).overflowY !== "visible");
  return scroller ? { top: scroller.scrollTop, left: scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop } : { top: -1, left: 0 };
});
const scrollTop = async (log: Locator) => (await scrolled(log)).top;

/** Opens the chat and waits until it has glided to its end: a click before that can land on the next line. */
const openAtEnd = async (app: App) => {
  await app.open();
  await expect(ended(app, "Map failed")).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => (await scrolled(transcript(app))).left).toBeLessThan(3);
};

test("a running helper: watch it work, and come back to the same place and the same draft", async ({ app }) => {
  const { page } = app;
  const run = await seed(app);
  await openAtEnd(app);
  await expect(line(app, "Footer")).toHaveAccessibleName("Open Footer, Running");
  await expect(line(app, "Page sections")).toHaveAccessibleName("Open Page sections, 2 workers, Running");
  await expect(line(app, "Hero section"), "a lead's worker is in the lead's window").toHaveCount(0);
  await expect(page.getByText("Build the footer for the bakery")).toHaveCount(0);
  await expect(page.getByTestId("chat-panel").getByText("Waiting for helpers…")).toBeVisible();
  await app.look("helpers-chat-running");

  await app.box.fill("And make the bread bigger");
  // Far enough above the end that the chat no longer follows new text, with the line still on the screen.
  await transcript(app).hover();
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(400);
  const before = await scrollTop(transcript(app));
  expect(before).toBeGreaterThan(0);

  for (const back of ["button", "Escape", "history"] as const) {
    // The second time by keyboard: the focus came back to the line.
    if (back === "button") await line(app, "Footer").click();
    else await page.keyboard.press("Enter");
    const footer = windowOf(app, "Footer");
    await expect(footer.getByRole("heading", { name: "Footer" })).toBeFocused();
    await expect(footer.getByText("Build the footer for the bakery.")).toBeVisible();
    await expect(app.box, "no message box over a helper").toBeHidden();
    await expect(footer.getByRole("button", { name: "Stop this helper" })).toBeVisible();
    if (back === "button") {
      await app.look("helpers-window-running");
      await run.work(run.footer, write("src/footer.tsx"), write("src/links.ts", "running"));
      await app.refresh();
      await expect(footer.getByText("links.ts").first()).toBeVisible();
      await footer.getByRole("button", { name: "Back to orchestrator" }).click();
    } else if (back === "Escape") await page.keyboard.press("Escape");
    else await page.goBack();
    await expect(footer).toHaveCount(0);
    await expect(app.box).toHaveValue("And make the bread bigger");
    await expect(line(app, "Footer")).toBeFocused();
    expect(await scrollTop(transcript(app)), `after ${back}`).toBe(before);
  }
  await expect(page.getByRole("button", { name: "Stop", exact: true }).first(), "Esc went back and stopped nothing").toBeVisible();
  expect((await app.t.run((ctx) => ctx.db.get(run.messageId)))!.status).toBe("processing");

  // It ends while its window is open.
  await line(app, "Footer").click();
  await run.finish(run.footer, { status: "done", summary: "The footer has the address and the hours." });
  await app.refresh();
  await expect(windowOf(app, "Footer").getByText("The footer has the address and the hours.")).toBeVisible();
  await expect(windowOf(app, "Footer").getByText(/when the whole run is over/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(line(app, "Footer")).toHaveAccessibleName("Open Footer, Done");
});

test("a finished and a failed helper, and what can be done with them after the run", async ({ app }) => {
  const { page } = app;
  const run = await seed(app);
  await openAtEnd(app);
  await line(app, "Menu").click();
  const menu = windowOf(app, "Menu");
  await expect(menu.getByText("Prices are in euros")).toBeVisible();
  await menu.getByText("Details").click();
  await expect(menu.getByText("Haiku 5.5")).toBeVisible();
  await app.look("helpers-window-finished");
  await menu.getByRole("button", { name: "Back to orchestrator" }).click();

  await ended(app, "Map failed").click();
  const map = windowOf(app, "Map");
  await expect(map.getByText("The map needs a key that this project does not have.")).toBeVisible();
  await app.look("helpers-window-failed");

  await app.t.mutation(api.system.updateMessageStatus, { internalKey, messageId: run.messageId, status: "cancelled" });
  await app.refresh();
  await map.getByRole("button", { name: "Repeat or correct" }).click();
  await page.getByLabel("What should change?").fill("Use a drawn map instead");
  await page.getByRole("button", { name: "Send correction" }).click();
  await expect.poll(() => app.posts.filter(({ path }) => path === "/api/messages").map(({ body }) => (body as { message: string }).message))
    .toEqual([expect.stringContaining("Use a drawn map instead")]);
  await expect(map, "the message is in the chat, so the chat shows").toHaveCount(0);
  await expect(app.box).toBeVisible();
});

test("a lead's workers are in its window, by keyboard alone, and a reload stays there", async ({ app }) => {
  const { page } = app;
  await seed(app);
  await openAtEnd(app);
  await line(app, "Page sections").focus();
  await page.keyboard.press("Enter");
  const lead = windowOf(app, "Page sections");
  await expect(lead.getByRole("heading", { name: "Page sections" })).toBeFocused();
  await expect(lead.getByRole("button", { name: "Open Price table, Queued" })).toBeVisible();
  await app.look("helpers-window-lead");
  await line(app, "Hero section").focus();
  await page.keyboard.press("Enter");
  const hero = windowOf(app, "Hero section");
  await expect(hero.getByRole("heading", { name: "Hero section" })).toBeFocused();

  await page.reload();
  if (app.chatIsTab) await page.getByRole("tab", { name: "Chat" }).click({ timeout: 30_000 });
  await expect(hero.getByRole("button", { name: "Back to Page sections" })).toBeVisible({ timeout: 30_000 });
  await hero.getByRole("button", { name: "Back to Page sections" }).focus();
  await page.keyboard.press("Enter");
  await expect(line(app, "Hero section")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(line(app, "Page sections")).toBeFocused();
  await expect(app.box).toBeVisible();
});

test("a helper that asks says so in the chat, and is answered in either place", async ({ app }) => {
  const { page, t } = app;
  const run = await seed(app);
  const ask = (agentTaskId: Id<"agentTasks">, question: string) => t.mutation(api.runQuestions.create, {
    internalKey, messageId: run.messageId, invocationId: agentTaskId, agentTaskId, question,
    options: [{ id: "yes", label: "Show the hours" }, { id: "no", label: "Leave them out" }], allowText: true, expiresAt: Date.now() + 600_000,
  });
  const statuses = () => t.run(async (ctx) => (await ctx.db.query("runQuestions").collect()).map(({ status }) => status));
  await openAtEnd(app);
  // The chat has come to rest, so only the question's own room can cover its end.
  await page.waitForTimeout(1000);
  await ask(run.footer, "Should the footer show the opening hours?");
  await app.refresh();
  await expect(line(app, "Footer")).toHaveAccessibleName("Open Footer, Needs your answer");
  await expect(page.getByTestId("chat-panel").getByText("Should the footer show the opening hours?")).toBeVisible();
  await expect(ended(app, "Map failed"), "the question takes room, and the chat stays at its end").toBeInViewport({ ratio: 1 });
  await app.look("helpers-chat-question");
  await line(app, "Footer").click();
  const footer = windowOf(app, "Footer");
  await expect(footer.getByText("Should the footer show the opening hours?")).toBeVisible();
  await app.look("helpers-window-question");
  await footer.getByRole("button", { name: /Show the hours/ }).click();
  await expect.poll(statuses).toEqual(["answered"]);
  await app.refresh();
  await footer.getByRole("button", { name: "Back to orchestrator" }).click();
  await expect(line(app, "Footer")).toHaveAccessibleName("Open Footer, Running");

  await ask(run.hero, "Should the hero show the bread?");
  await app.refresh();
  await expect(line(app, "Page sections")).toHaveAccessibleName("Open Page sections, 2 workers, Needs your answer");
});

test("another chat leaves the helper's window, and a phone has room to touch", async ({ app, browserName }) => {
  const { page } = app;
  await seed(app);
  await openAtEnd(app);
  if (app.phone) {
    for (const button of await page.locator("[data-helper]").all()) expect(await button.evaluate((element) => (element as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(44);
  }
  await line(app, "Menu").click();
  const menu = windowOf(app, "Menu");
  await expect(menu).toBeVisible();
  if (app.phone) {
    // The window's own; the run inside is the chat's.
    for (const button of await menu.locator(":is(button, summary):visible:not([role=log] *)").all()) {
      expect(await button.evaluate((element) => (element as HTMLElement).offsetHeight), await button.innerText()).toBeGreaterThanOrEqual(44);
    }
    await page.setViewportSize({ width: 320, height: 640 });
    await app.look("helpers-window-320");
  }
  // The palette makes a new chat from anywhere.
  await page.keyboard.press(browserName === "webkit" ? "Meta+k" : "Control+k");
  await page.getByRole("option", { name: /New (conversation|chat)/ }).first().click();
  await expect(menu).toHaveCount(0);
  await expect(app.box).toBeVisible();
  expect(new URL(page.url()).search).toBe("");
});
