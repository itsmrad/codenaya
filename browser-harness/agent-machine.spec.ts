import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { ALICE, type App, expect, KEY, test } from "./harness";

const MACHINE = "wss://700-box.e2b.test";
const PAGE = "https://claude.ai/oauth/authorize?code=true";
const BLUE = "\x1b[94m";

/** The narrowest phone we build for. */
const narrow = async ({ page, phone }: App) => { if (phone) await page.setViewportSize({ width: 375, height: 812 }); };

/** The machine's end of the terminal: Claude Code's own login as it looks there, which takes any code. */
const machine = async ({ page, t, routes, projectId }: App) => {
  const typed: string[] = [];
  let signedIn = false;
  let machineId!: Id<"agentMachines">;
  const make = async () => {
    machineId = await t.run((ctx) => ctx.db.insert("agentMachines", {
      projectId, ownerId: ALICE, provider: "e2b", sandboxId: "box", lastUsedAt: Date.now(), deleteAt: Date.now() + 14 * 86_400_000,
    }));
  };
  await page.routeWebSocket(`${MACHINE}/`, (socket) => {
    socket.onMessage((message) => {
      const text = message.toString();
      typed.push(text);
      if (typed.length === 1) {
        socket.send(Buffer.from(`Opening browser to sign in…\r\nIf the browser didn't open, visit:\r\n\x1b]8;;${PAGE}\x07${BLUE}${PAGE}\x1b[39m\x1b]8;;\x07\r\nPaste code here if prompted > `));
      } else if (text.includes("\r")) {
        signedIn = true;
        socket.send(Buffer.from("\r\nLogin successful.\r\n"));
        void socket.close({ code: 4000 });
      } else socket.send(Buffer.from("*".repeat(text.length)));
    });
  });
  routes["/api/agent-machine"] = async ({ action }: { action: string }) => {
    if (action === "open") return { url: MACHINE, ticket: "one-time-ticket" };
    if (action === "delete") {
      await t.mutation(api.agentMachines.recordDelete, { internalKey: KEY, machineId, isDeleted: true });
      return { deleted: true };
    }
    if (action === "sign-out") signedIn = false;
    await t.mutation(api.agentMachines.recordSignIn, { internalKey: KEY, machineId, signedIn });
    return { signedIn };
  };
  return { typed, make };
};

test("signing in to Claude Code on an agent machine, signing out, and deleting it", async ({ app }) => {
  const { page, posts } = app;
  await narrow(app);
  // Before the page: only what loads after it has its sockets answered here.
  const { typed, make } = await machine(app);
  await page.goto("/settings/ai-providers");
  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "Claude plan" }) });
  const connect = section.getByRole("button", { name: "Connect Claude" });
  await expect(connect).toBeEnabled({ timeout: 30_000 });
  await expect(section.getByText("Chats don't use your Claude plan yet.")).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await app.look("claude-plan-empty");

  // By keyboard. The only project is chosen already.
  await connect.focus();
  await page.keyboard.press("Enter");
  const choose = page.getByRole("dialog", { name: "Connect Claude" });
  await expect(choose.getByRole("combobox", { name: "Project" })).toHaveText("Bakery shop");
  await app.look("claude-plan-choose", "[role=dialog]");
  if (app.phone) for (const button of await choose.getByRole("button", { name: /Cancel|Continue/ }).all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Escape");
  await expect(choose).toBeHidden();
  await expect(connect).toBeFocused();
  await page.keyboard.press("Enter");
  await make();
  await choose.getByRole("button", { name: "Continue to sign-in" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Sign in to Claude Code" });
  await expect(dialog.getByRole("button", { name: "Open sign-in page" })).toBeVisible();
  await app.look("agent-machine-terminal", "[role=dialog]");
  // Escape belongs to the program in the terminal.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await page.keyboard.type("the-code");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Signed in on the machine for Bakery shop")).toBeVisible();
  await expect(dialog).toBeHidden();
  await app.refresh();
  const row = page.getByRole("listitem", { name: "Bakery shop" });
  await expect(row.getByText("Signed in", { exact: true })).toBeVisible();
  await expect(section.getByText("Every project of yours is in this list already.")).toBeVisible();
  if (app.phone) for (const button of await section.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await section.scrollIntoViewIfNeeded();
  await app.look("claude-plan-signed-in");

  // The code went to the machine alone. The ticket went first, and only there.
  expect(JSON.parse(typed[0])).toMatchObject({ ticket: "one-time-ticket", cols: expect.any(Number), rows: expect.any(Number) });
  expect(typed.slice(1).join("")).toContain("the-code\r");
  expect(JSON.stringify(posts)).not.toMatch(/the-code|one-time-ticket/);

  await row.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("Signed out", { exact: true })).toBeVisible();
  await app.refresh();
  await expect(row.getByText("Not signed in")).toBeVisible();
  await expect(row.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Delete the machine for Bakery shop" }).click();
  await app.look("agent-machine-delete", "[role=alertdialog]");
  await page.getByRole("button", { name: "Delete machine" }).click();
  await expect(page.getByText("Machine deleted")).toBeVisible();
  await app.refresh();
  await expect(row).toBeHidden();
});

test("an agent machine that doesn't start, and a connection that is lost", async ({ app }) => {
  const { page, routes } = app;
  await narrow(app);
  await (await machine(app)).make();
  const works = routes["/api/agent-machine"];
  routes["/api/agent-machine"] = () => Response.json({ error: "Something went wrong with the machine. Try again." }, { status: 502 });
  await page.goto("/settings/ai-providers");
  await page.getByRole("button", { name: "Other ways to sign in" }).click({ timeout: 30_000 });
  await expect(page.getByRole("alert").getByText("Something went wrong with the machine.")).toBeVisible();
  await app.look("agent-machine-failed", "[role=dialog]");

  await page.routeWebSocket(`${MACHINE}/`, (socket) => void socket.close({ code: 4401 }));
  routes["/api/agent-machine"] = works;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The connection to the machine was lost.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("connecting Claude with several projects, at the limit, and without a project", async ({ app }) => {
  const { page, t, projectId } = app;
  await narrow(app);
  const { make } = await machine(app);
  const others = await t.run((ctx) => Promise.all(["Garden club", "Night market", "Tide tables"].map((name) =>
    ctx.db.insert("projects", { name, ownerId: ALICE, updatedAt: Date.now() }))));
  await page.goto("/settings/ai-providers");
  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "Claude plan" }) });
  const connect = section.getByRole("button", { name: "Connect Claude" });
  await connect.click({ timeout: 30_000 });
  const choose = page.getByRole("dialog", { name: "Connect Claude" });
  await expect(choose.getByRole("button", { name: "Continue to sign-in" })).toBeDisabled();
  await choose.getByRole("combobox", { name: "Project" }).click();
  await page.getByRole("option", { name: "Garden club" }).click();
  await make();
  await choose.getByRole("button", { name: "Continue to sign-in" }).click();
  await expect(page.getByRole("dialog", { name: "Sign in to Claude Code" }).getByRole("button", { name: "Open sign-in page" })).toBeVisible();
  expect(app.posts.find(({ body }) => JSON.stringify(body)?.includes('"open"'))).toMatchObject({ body: { projectId: others[0] } });
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

  await t.run((ctx) => Promise.all(others.slice(0, 2).map((id) => ctx.db.insert("agentMachines", {
    projectId: id, ownerId: ALICE, provider: "e2b", sandboxId: id, lastUsedAt: Date.now(), deleteAt: Date.now() + 86_400_000,
  }))));
  await app.refresh();
  await expect(section.getByText("You can have 3 projects here. Delete one to add another.")).toBeVisible();
  await expect(connect).toBeDisabled();
  await section.scrollIntoViewIfNeeded();
  await app.look("claude-plan-limit");

  await t.run(async (ctx) => {
    for (const { _id } of await ctx.db.query("agentMachines").collect()) await ctx.db.delete(_id);
    for (const id of [projectId, ...others]) await ctx.db.delete(id);
  });
  await app.refresh();
  await expect(section.getByText("Create a project first.")).toBeVisible();
  await expect(connect).toBeDisabled();
  await app.look("claude-plan-no-project");
});
