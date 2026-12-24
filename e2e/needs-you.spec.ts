import { expect, test, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { userConvexClient } from "./convex-client";
import { hasPreviewFixtureEnv } from "./preview-fixtures";

/**
 * The "Needs you" list: the owner's waiting tool approvals on every signed-in
 * page. The questions are seeded, so no run or provider is needed.
 */

const PREFIX = "e2e-needs-you";

/** Two projects with a connection each; `ask` puts a question in one. */
const seed = async (page: Page) => {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY!;
  const system = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
  const user = await userConvexClient(page);
  const userId = await page.evaluate(() => (window as unknown as { Clerk: { user: { id: string } } }).Clerk.user.id);
  for (const project of await user.query(api.projects.get, {})) {
    if (project.name.startsWith(PREFIX)) await user.mutation(api.projects.remove, { id: project._id });
  }
  for (const connection of await user.query(api.integrations.listUserConnections, {})) {
    if (connection.label === PREFIX) await user.mutation(api.integrations.deleteUserConnection, { id: connection._id });
  }

  const project = async (name: string) => {
    const projectId = await user.mutation(api.projects.create, { name: `${PREFIX} ${name}` });
    const { projectConnectionId } = await system.mutation(api.system.createUserConnection, {
      internalKey, userId, projectId, providerId: "github", label: PREFIX, authMode: "api_key",
      serverUrl: "https://example.com/mcp", credentialRef: "e2e", maskedPreview: "****", scopes: [],
      kekProvider: "local", kekKeyId: "k", wrappedDek: "d", ciphertext: "c", iv: "i", authTag: "a",
    });
    return { projectId, projectConnectionId: projectConnectionId!, name: `${PREFIX} ${name}` };
  };
  const ask = (
    target: { projectId: Id<"projects">; projectConnectionId: Id<"projectConnections"> },
    toolName: string,
    ttl = 15 * 60_000,
  ) =>
    system.mutation(api.system.createMcpApproval, {
      internalKey,
      projectId: target.projectId,
      projectConnectionId: target.projectConnectionId,
      providerId: "github",
      toolName,
      argsPreview: '{\n  "title": "secret-argument"\n}',
      expiresAt: Date.now() + ttl,
    });
  return { user, ask, blog: await project("blog"), shop: await project("shop") };
};

const open = async (page: Page) => {
  // A project page must not start a real sandbox.
  await page.route("**/api/sandbox", (route) =>
    route.fulfill({
      contentType: "application/x-ndjson",
      body: `${JSON.stringify({ type: "ready", sandboxId: "e2e-sandbox", previewUrl: "about:blank" })}\n`,
    }),
  );
  await page.route("**/api/sandbox/**", (route) => route.fulfill({ json: {} }));
  await signIn(page);
  await page.goto("/");
  await page.waitForFunction(() => (window as unknown as { Clerk?: { user?: unknown } }).Clerk?.user);
};

const entry = (page: Page) => page.getByRole("button", { name: /^Needs you/ });
const list = (page: Page) => page.getByRole("dialog", { name: "Needs you" });
const card = (page: Page, tool: string) => list(page).getByRole("region", { name: `GitHub wants to run ${tool}` });

test.describe("needs you", () => {
  test.skip(
    !hasClerkCredentials() || !hasPreviewFixtureEnv(),
    "Needs CLERK_SECRET_KEY, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, NEXT_PUBLIC_CONVEX_URL and CODENAYA_CONVEX_INTERNAL_KEY",
  );
  // One user's list, so the tests can't share it.
  test.describe.configure({ mode: "serial" });

  test("lists questions from every project and sends each answer once", async ({ page }) => {
    test.setTimeout(180_000);
    let answers = 0;
    page.on("websocket", (socket) =>
      socket.on("framesent", ({ payload }) => {
        if (String(payload).includes("integrations:resolveApproval")) answers++;
      }),
    );
    await open(page);
    const { user, ask, blog, shop } = await seed(page);
    await expect(entry(page)).toBeHidden();

    await ask(blog, "create_issue");
    await ask(shop, "delete_branch");
    await expect(entry(page)).toHaveAccessibleName("Needs you 2");
    await expect(page.locator("[aria-live=polite]").filter({ hasText: "Needs you:" })).toBeAttached();
    // Nothing opened or took the focus on its own.
    await expect(list(page)).toBeHidden();
    await expect(entry(page)).not.toBeFocused();

    await entry(page).focus();
    await page.keyboard.press("Enter");
    await expect(card(page, "create_issue")).toContainText("secret-argument");
    await expect(card(page, "create_issue").getByRole("link", { name: blog.name })).toHaveAttribute(
      "href",
      `/projects/${blog.projectId}`,
    );

    await card(page, "delete_branch").getByRole("button", { name: "Approve this run" }).dblclick();
    // Answered cards stay put, so the second click of a double press lands on nothing.
    await expect(card(page, "delete_branch")).toContainText("Answered");
    await expect(list(page)).toContainText("You approved it.");
    // The pressed button is disabled now; the keyboard stays in the list.
    expect(await list(page).evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await expect(entry(page)).toHaveAccessibleName("Needs you 1");
    expect(answers).toBe(1);
    expect(await user.query(api.integrations.listPendingApprovals, { projectId: shop.projectId })).toEqual([]);

    // Answered elsewhere while the list is open.
    const [waiting] = await user.query(api.integrations.listPendingApprovals, { projectId: blog.projectId });
    await ask(shop, "merge_pull_request", 8_000);
    await user.mutation(api.integrations.resolveApproval, { id: waiting._id, decision: "denied" });
    await expect(card(page, "create_issue")).toContainText("Answered");

    // At its deadline the buttons stop and nothing is sent.
    await expect(card(page, "merge_pull_request")).toContainText("Expired");
    for (const button of await card(page, "merge_pull_request").getByRole("button").all()) {
      await expect(button).toBeDisabled();
    }
    await page.keyboard.press("Escape");
    await expect(entry(page)).toBeHidden();
    expect(answers).toBe(1);

    // Following a card's link closes the list, and it forgets what it had closed.
    await ask(shop, "close_issue");
    await entry(page).click();
    await card(page, "close_issue").getByRole("button", { name: "Deny" }).click();
    await expect(card(page, "close_issue")).toContainText("Answered");
    await card(page, "close_issue").getByRole("link", { name: shop.name }).click();
    await page.waitForURL(`**/projects/${shop.projectId}`);
    await ask(blog, "add_label");
    await entry(page).click();
    await expect(card(page, "add_label")).toBeVisible();
    await expect(card(page, "close_issue")).toHaveCount(0);
  });

  test("leaves a question to the project chat that shows it", async ({ page }) => {
    test.setTimeout(180_000);
    await open(page);
    const { ask, blog, shop } = await seed(page);
    await ask(blog, "create_issue");
    await ask(shop, "delete_branch");

    await page.goto(`/projects/${blog.projectId}`);
    await expect(page.getByRole("region", { name: "Approval required for GitHub tool create_issue" })).toBeVisible({
      timeout: 60_000,
    });
    await expect(entry(page)).toHaveAccessibleName("Needs you 1");

    // With the chat closed, the question is nowhere else on screen.
    await page.keyboard.press("Control+k");
    await page.getByRole("option", { name: "Toggle chat panel" }).click();
    await expect(entry(page)).toHaveAccessibleName("Needs you 2");
  });

  test("tells a hidden tab about a new question once", async ({ page }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => {
      localStorage.setItem("codenaya:build-tab-notification", "true");
      const state = window as unknown as { notes: object[]; last: Notification | null };
      state.notes = [];
      class FakeNotification {
        static permission = "granted";
        onclick: (() => void) | null = null;
        constructor(title: string, options: NotificationOptions) {
          state.notes.push({ title, ...options });
          state.last = this as unknown as Notification;
        }
        close() {}
      }
      window.Notification = FakeNotification as unknown as typeof Notification;
      Object.defineProperty(document, "visibilityState", {
        get: () => (sessionStorage.getItem("hidden") ? "hidden" : "visible"),
      });
    });
    const notes = () => page.evaluate(() => (window as unknown as { notes: object[] }).notes);

    await open(page);
    const { ask, blog, shop } = await seed(page);
    await page.evaluate(() => sessionStorage.setItem("hidden", "1"));
    const id = await ask(blog, "create_issue");

    await expect.poll(async () => (await notes()).length).toBe(1);
    expect((await notes())[0]).toMatchObject({ title: "Codenaya needs you", tag: `codenaya-approval-${id}` });
    expect(JSON.stringify(await notes())).not.toContain("secret-argument");

    await page.evaluate(() => (window as unknown as { last: { onclick: () => void } }).last.onclick());
    await expect(card(page, "create_issue")).toBeVisible();

    await page.reload();
    await expect(entry(page)).toHaveAccessibleName("Needs you 1", { timeout: 60_000 });
    expect(await notes()).toEqual([]);
    await ask(shop, "delete_branch");
    await expect.poll(async () => (await notes()).length).toBe(1);
  });
});
