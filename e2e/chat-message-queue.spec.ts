import { expect, type Page, test } from "@playwright/test";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";
import { STUB_MODEL, startStubProvider } from "./stub-provider";

/**
 * Messages sent during a run wait on the server and start one after another
 * (ADR 0020). A stub provider plays the model and holds each run until the test
 * lets it go, so this needs the Inngest dev server, as in `byok-agent-run.spec.ts`.
 */
test.describe.serial("message queue", () => {
  test.skip(!hasClerkCredentials(), "Needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

  const apiKey = `sk-e2e-queue-${Date.now()}-wxyz`;
  const label = `Queue ${Date.now()}`;
  let stub: Awaited<ReturnType<typeof startStubProvider>>;
  let page: Page;
  let keyId: Id<"aiProviderKeys"> | undefined;
  let projectId: Id<"projects">;
  let release = () => {};
  let held = Promise.resolve();
  const holdRuns = () => {
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
  };

  const composer = () => page.getByPlaceholder("Describe a change or ask a question…");
  const waiting = () => page.getByRole("region", { name: "Waiting messages" });
  const running = () => page.locator('[data-run-status="running"]');
  const open = async () => {
    await page.goto(`/projects/${projectId}?engine=webcontainer`);
    // The dev-tools badge covers the composer's bottom-left corner.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    // The run started at desktop width, which leaves the project on Preview; phones reopen that tab.
    if (page.viewportSize()!.width < 768) await page.getByRole("tab", { name: "Chat" }).click();
    await expect(composer()).toBeVisible({ timeout: 60_000 });
  };
  const send = async (text: string) => {
    await composer().fill(text);
    // Enter does nothing while the message before it is still being saved, and one
    // user may only send so many a minute (429), which these tests reach together.
    await expect(async () => {
      const sent = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/messages", { timeout: 2_000 });
      await composer().press("Enter");
      expect((await sent).status()).toBe(200);
    }).toPass({ timeout: 90_000, intervals: [500, 5_000] });
    await expect(composer()).toHaveValue("");
  };
  /** What was asked in the project's newest chat, in order. */
  const asked = async () => {
    const user = await userConvexClient(page);
    const [chat] = await user.query(api.conversations.getByProject, { projectId });
    const messages = await user.query(api.conversations.getMessages, { conversationId: chat._id });
    return messages.filter(({ role }) => role === "user").map(({ content }) => content);
  };

  test.beforeAll(async ({ browser }) => {
    stub = await startStubProvider(apiKey, {
      reply: "Done with this one.",
      hold: (request) => (request.tools?.length ? held : undefined),
    });
    // Its own context, so a test can open a second tab in it.
    page = await (await browser.newContext()).newPage();
    await signIn(page);
    const response = await page.request.post("/api/ai-providers", {
      data: { provider: "custom", apiKey, label, baseUrl: stub.baseUrl, modelIds: [STUB_MODEL] },
    });
    expect(response.status()).toBe(200);
    keyId = (await response.json()).keyId;
  });

  test.beforeEach(async () => {
    const user = await userConvexClient(page);
    projectId = await user.mutation(api.projects.create, { name: `e2e-queue-${Date.now()}` });
    await open();
    const trigger = page.getByRole("combobox", { name: "Agent model" });
    await trigger.click();
    await page.getByRole("group", { name: new RegExp(label) }).getByRole("option", { name: STUB_MODEL }).click();
    holdRuns();
    await send("First");
    await expect(running()).toBeVisible({ timeout: 60_000 });
  });

  test.afterEach(async () => {
    release();
    const user = await userConvexClient(page);
    await user.mutation(api.projects.remove, { id: projectId }).catch(() => {});
  });

  test.afterAll(async () => {
    if (keyId) await (await userConvexClient(page)).mutation(api.aiProviders.remove, { keyId }).catch(() => {});
    await page?.context().close();
    stub?.server.close();
  });

  test("keeps several through a reload, lets them be changed, and starts them with no tab open", async () => {
    test.setTimeout(240_000);
    const errors = collectConsoleErrors(page);
    await send("Add a footer");
    await send("Add a header");
    await send("Never mind this");
    await expect(waiting().getByRole("listitem")).toHaveText([/Add a footer/, /Add a header/, /Never mind this/]);
    // An empty Enter does nothing, and the run lives on.
    await composer().press("Enter");
    await expect(running()).toBeVisible();

    await page.reload();
    await expect(waiting().getByRole("listitem")).toHaveCount(3, { timeout: 60_000 });
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });

    await waiting().getByRole("button", { name: "Remove queued message" }).last().click();
    await waiting().getByRole("button", { name: "Edit queued message" }).first().click();
    const edit = waiting().getByRole("textbox", { name: "Edit queued message" });
    await edit.fill("Add a footer with links");
    await edit.press("Enter");
    // Until the edit is saved, the first row has no move button.
    await expect(edit).toHaveCount(0);
    await waiting().getByRole("button", { name: "Move queued message" }).first().click();
    await page.getByRole("menuitem", { name: "Move down" }).click();
    await expect(waiting().getByRole("listitem")).toHaveText([/Add a header/, /Add a footer with links/]);

    // Another device: the same list.
    const other = await page.context().newPage();
    await other.goto(page.url());
    await expect(other.getByRole("region", { name: "Waiting messages" }).getByRole("listitem")).toHaveCount(2, { timeout: 60_000 });
    await other.close();

    // Away from the project. An app page, since reading the messages needs the sign-in.
    await page.goto("/settings");
    await page.waitForFunction(() => !!(window as { Clerk?: { session?: unknown } }).Clerk?.session);
    release();
    await expect.poll(asked, { timeout: 120_000 }).toEqual(["First", "Add a header", "Add a footer with links"]);
    await open();
    await expect(page.getByText("Done with this one.")).toHaveCount(3, { timeout: 60_000 });
    await expect(waiting()).toHaveCount(0);
    expect(errors.filter((error) => !/webcontainer-api\.io/.test(error))).toEqual([]);
  });

  test("adds to the work of the run when that is picked, on a phone too", async () => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await open();
    await expect(running()).toBeVisible({ timeout: 60_000 });
    const choices = () => page.getByRole("button", { name: "When to send during a run" }).click();
    const choice = (name: string) => page.getByRole("menuitemradio", { name, exact: true });
    await choices();
    await expect(choice("After this")).toBeChecked();
    await page.keyboard.press("Escape");
    await send("Add a footer");
    await choices();
    await choice("Add to this work").click();
    await send("Use blue");
    await expect(waiting().getByRole("listitem")).toHaveText([/Use blue.*Read at the next step/, /Add a footer/]);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);

    // The first answer is a tool call, so the run has a next step to read it in.
    release();
    await expect(page.getByText("Done with this one.")).toHaveCount(2, { timeout: 120_000 });
    expect(await asked()).toEqual(["First", "Use blue", "Add a footer"]);
    await expect(waiting()).toHaveCount(0);
    // Folded or not, what was added stays in view.
    await expect(page.locator("[data-run-status]").first().getByText("Use blue")).toBeVisible();

    // The choice is remembered.
    holdRuns();
    await send("Second");
    await expect(running()).toBeVisible({ timeout: 60_000 });
    await choices();
    await expect(choice("Add to this work")).toBeChecked();
    await choice("After this").click();
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test("Stop holds them until they are sent, on a phone too", async () => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await open();
    await expect(running()).toBeVisible({ timeout: 60_000 });
    await send("Add a footer");
    await send("Add a header");
    await expect(waiting().getByRole("listitem")).toHaveCount(2);

    // Past the time in which a Stop asks for a second press.
    await page.waitForTimeout(1_600);
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(waiting().getByRole("status")).toContainText("You stopped the run.", { timeout: 30_000 });
    await expect(running()).toHaveCount(0);
    expect(await asked()).toEqual(["First"]);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);

    await waiting().getByRole("button", { name: "Combine into one" }).click();
    await expect(waiting().getByRole("listitem")).toHaveCount(1);
    release();
    await waiting().getByRole("button", { name: "Send now" }).click();
    await expect.poll(asked, { timeout: 60_000 }).toEqual(["First", "Add a footer\n\nAdd a header"]);
    await expect(waiting()).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 720 });
  });
});
