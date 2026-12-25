import { expect, test, type Locator, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { userConvexClient } from "./convex-client";
import { hasPreviewFixtureEnv } from "./preview-fixtures";

/**
 * The "Needs you" list: the owner's waiting tool approvals, opened from the
 * signed-in headers. The questions are seeded, so no run or provider is needed.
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

  for (const width of [1440, 390]) {
    test(`keeps every card in place in an open list at ${width}px`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: 844 });
      await open(page);
      const { user, ask, blog, shop } = await seed(page);
      await ask(blog, "create_issue");
      await entry(page).click();
      // A card's box once the open animation is over.
      const box = async (tool: string) => {
        await list(page).evaluate((element) => Promise.all(element.getAnimations().map((a) => a.finished)));
        return card(page, tool).boundingBox();
      };
      const first = await box("create_issue");
      await expect(list(page)).toHaveAttribute("data-side", "bottom");

      // A new question goes below, under the pointer of nobody.
      await ask(shop, "delete_branch", 8_000);
      await expect(card(page, "delete_branch")).toBeVisible();
      expect(await box("create_issue")).toEqual(first);
      const second = await box("delete_branch");

      // Closing the card above swaps a long note for a short one. Nothing below moves.
      const [waiting] = await user.query(api.integrations.listPendingApprovals, { projectId: blog.projectId });
      await user.mutation(api.integrations.resolveApproval, { id: waiting._id, decision: "approved" });
      await expect(card(page, "create_issue")).toContainText("Answered");
      expect(await box("create_issue")).toEqual(first);
      expect(await box("delete_branch")).toEqual(second);

      // A short window does not flip the list above the header.
      await page.setViewportSize({ width, height: 320 });
      await expect(list(page)).toHaveAttribute("data-side", "bottom");
    });
  }

  test("never says nothing ran for a question answered elsewhere", async ({ page }) => {
    test.setTimeout(180_000);
    await open(page);
    const { user, ask, blog } = await seed(page);
    await ask(blog, "create_issue", 12_000);
    await entry(page).click();
    await expect(card(page, "create_issue")).toBeVisible();
    const [waiting] = await user.query(api.integrations.listPendingApprovals, { projectId: blog.projectId });
    await user.mutation(api.integrations.resolveApproval, { id: waiting._id, decision: "approved" });
    await expect(card(page, "create_issue")).toContainText("Answered");

    await page.waitForTimeout(waiting.expiresAt - Date.now() + 2_000);
    await expect(card(page, "create_issue")).toContainText("Answered");
    await expect(list(page)).not.toContainText("Nothing ran");
  });

  test("reads a second question with the same words", async ({ page }) => {
    test.setTimeout(180_000);
    await open(page);
    const { ask, blog } = await seed(page);
    const spoken = page.locator("p[aria-live=polite] > span").filter({ hasText: "Needs you:" });
    await ask(blog, "create_issue");
    const first = await spoken.elementHandle();
    await ask(blog, "create_issue");
    // The same words in a new node: a live region says nothing about an unchanged one.
    await expect.poll(() => first!.evaluate((node) => node.isConnected)).toBe(false);
    await expect(spoken).toHaveText(await first!.evaluate((node) => node.textContent ?? ""));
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

    // A new question for the chat on screen never enters the open list.
    await entry(page).click();
    await ask(blog, "add_label");
    await expect(page.getByRole("region", { name: "Approval required for GitHub tool add_label" })).toBeVisible();
    await page.waitForTimeout(1_500);
    await expect(card(page, "add_label")).toHaveCount(0);
    await expect(entry(page)).toHaveAccessibleName("Needs you 1");
    await page.keyboard.press("Escape");

    // With the chat closed, the question is nowhere else on screen.
    await page.keyboard.press("Control+k");
    await page.getByRole("option", { name: "Toggle chat panel" }).click();
    await expect(entry(page)).toHaveAccessibleName("Needs you 3");
  });

  test("tells a hidden tab about a new question once", async ({ page }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => {
      localStorage.setItem("codenaya:build-tab-notification", "true");
      const state = window as unknown as { notes: object[]; last: Notification | null };
      state.notes = [];
      class FakeNotification {
        static permission = "granted";
        set onclick(click: () => void) {
          this.click = click;
          // The quickest possible click: before the list has had its first look.
          if (sessionStorage.getItem("click-at-once")) queueMicrotask(click);
        }
        get onclick() {
          return this.click;
        }
        click = () => {};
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
    const { user, ask, blog, shop } = await seed(page);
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
    // Nothing waiting, so no entry is drawn yet when the next click lands.
    await user.mutation(api.integrations.resolveApproval, { id, decision: "denied" });
    await expect(entry(page)).toBeHidden();
    await page.evaluate(() => sessionStorage.setItem("click-at-once", "1"));
    await ask(shop, "delete_branch");
    await expect.poll(async () => (await notes()).length).toBe(1);
    await expect(card(page, "delete_branch")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/");
  });

  test("keeps Help, theme and the avatar on the project row while something waits", async ({ page }) => {
    test.setTimeout(180_000);
    await open(page);
    const { user, ask, blog, shop } = await seed(page);
    await page.goto(`/projects/${shop.projectId}`);
    await expect(page.getByRole("button", { name: "Publish" })).toBeVisible({ timeout: 60_000 });
    await ask(blog, "create_issue");
    await expect(entry(page)).toHaveAccessibleName("Needs you 1");

    const fullyOnScreen = async (locator: Locator) => {
      await expect(locator).toBeVisible();
      const box = await locator.boundingBox();
      const view = page.viewportSize()!;
      expect(box).toBeTruthy();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(view.width + 0.5);
    };
    const headerFits = async () => {
      await fullyOnScreen(page.getByRole("button", { name: "Help" }));
      await fullyOnScreen(page.getByRole("button", { name: "Toggle theme" }));
      await fullyOnScreen(page.locator("nav img").last());
      await fullyOnScreen(entry(page));
    };
    const projectNav = () => page.locator("nav").filter({ has: page.getByRole("button", { name: "Help" }) });
    const insideNav = async (locator: Locator) => {
      await expect(locator).toBeVisible();
      const box = await locator.boundingBox();
      const nav = await projectNav().boundingBox();
      expect(box).toBeTruthy();
      expect(nav).toBeTruthy();
      expect(box!.x).toBeGreaterThanOrEqual(nav!.x - 0.5);
      expect(box!.x + box!.width).toBeLessThanOrEqual(nav!.x + nav!.width + 0.5);
    };
    const headerFitsNav = async () => {
      await insideNav(page.getByRole("button", { name: "Help" }));
      await insideNav(page.getByRole("button", { name: "Toggle theme" }));
      await insideNav(page.locator("nav img").last());
      await insideNav(entry(page));
    };

    await page.setViewportSize({ width: 1108, height: 900 });
    await headerFits();
    await page.setViewportSize({ width: 1130, height: 900 });
    await headerFitsNav();

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(entry(page).locator("[data-label]")).toBeVisible();
    await headerFits();

    const sash = page.locator(".sash").first();
    const sashBox = await sash.boundingBox();
    const chat = await page.evaluate(
      () => document.querySelector("[data-chat-pane]")?.parentElement?.getBoundingClientRect().width ?? 0,
    );
    await page.mouse.move(sashBox!.x + sashBox!.width / 2, sashBox!.y + sashBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(sashBox!.x + sashBox!.width / 2 + (580 - chat), sashBox!.y + sashBox!.height / 2, {
      steps: 12,
    });
    await page.mouse.up();
    await expect
      .poll(() =>
        page.evaluate(() => document.querySelector("[data-chat-pane]")?.parentElement?.getBoundingClientRect().width ?? 0),
      )
      .toBeGreaterThan(560);
    await headerFits();

    await user.mutation(api.showcase.publish, {
      projectId: shop.projectId,
      title: shop.name,
      description: "e2e needs-you published header",
      techStack: [],
      designStyle: [],
      category: "tool",
    });
    // Back to the usual chat width: the one dragged above is kept.
    await page.evaluate((id) => localStorage.removeItem(`codenaya:ide-layout:${id}`), shop.projectId);
    await page.goto(`/projects/${shop.projectId}`);
    await expect(page.getByRole("button", { name: "Published" })).toBeVisible({ timeout: 60_000 });
    await expect(entry(page)).toHaveAccessibleName("Needs you 1");
    await page.setViewportSize({ width: 1152, height: 900 });
    await headerFitsNav();
  });
});
