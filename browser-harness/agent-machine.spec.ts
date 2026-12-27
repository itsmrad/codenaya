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
  await page.goto("/settings/workspace");
  await expect(page.getByRole("heading", { name: "Agent machines" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Set up and sign in" })).toBeDisabled();
  await page.getByRole("combobox", { name: "Project for a new machine" }).scrollIntoViewIfNeeded();
  await app.look("agent-machines-empty");

  await make();
  await app.refresh();
  const row = page.getByRole("listitem", { name: "Bakery shop" });
  await expect(row.getByText("Not signed in")).toBeVisible();
  if (app.phone) for (const button of await row.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await row.scrollIntoViewIfNeeded();
  await app.look("agent-machines-list");

  await row.getByRole("button", { name: "Sign in", exact: true }).click();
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
  await expect(row.getByText("Signed in", { exact: true })).toBeVisible();

  // The code went to the machine alone. The ticket went first, and only there.
  expect(JSON.parse(typed[0])).toMatchObject({ ticket: "one-time-ticket", cols: expect.any(Number), rows: expect.any(Number) });
  expect(typed.slice(1).join("")).toContain("the-code\r");
  expect(JSON.stringify(posts)).not.toMatch(/the-code|one-time-ticket/);

  await row.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("Signed out", { exact: true })).toBeVisible();
  await app.refresh();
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
  await page.goto("/settings/workspace");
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
