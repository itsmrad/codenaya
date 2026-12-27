import { expect, test, type Page } from "@playwright/test";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { EMPTY_CHAT_TITLE } from "./chat-fixtures";
import { hasClerkCredentials, signIn } from "./clerk-auth";
import { collectConsoleErrors } from "./console-errors";
import { userConvexClient } from "./convex-client";
import { STUB_MODEL, type StubChatRequest, startStubProvider, stubRole, systemPrompt } from "./stub-provider";

/**
 * A whole swarm run (ADR 0013, 0027) on a stubbed BYOK key: the orchestrator
 * delegates two pages and says so, each worker writes its own file, and once
 * both have reported the orchestrator checks the build and replies. Needs the
 * Inngest dev server serving this app, as in `byok-agent-run.spec.ts`.
 */

const PROMPT = "Build a pizzeria site with home and menu pages";
const TASKS = [
  { id: "home", title: "Home page", path: "src/pages/home.ts" },
  { id: "menu", title: "Menu page", path: "src/pages/menu.ts" },
];
const ORCHESTRATOR_REPLY = "The pizzeria site is ready.";
const STARTED_REPLY = "I started two helpers.";
const QUESTION = "Will it have a dark mode?";
const ANSWER = "Yes, both pages get one.";
const HELPER_QUESTION = "Are prices in euros?";
const HELPER_ANSWER = "Yes, in euros.";

const DELEGATE = {
  name: "delegateTasks",
  arguments: {
    tasks: TASKS.map(({ id, title, path }) => ({ id, title, brief: `Build the ${title.toLowerCase()}.`, ownedPaths: [path] })),
  },
};

/** The worker's own task section of its system prompt (see `swarm-worker.ts`). */
const ownedPath = (request: StubChatRequest) =>
  systemPrompt(request).match(/## Your task: .+\nOwned paths: (.+)/)?.[1] ?? "";

const writeOwnFile = (request: StubChatRequest) => {
  const path = ownedPath(request);
  return { name: "writeFiles", arguments: { files: [{ path, content: `export const page = "${path}";\n` }] } };
};

/** Calls and results lie after what the orchestrator is asked now. */
const lastAsked = (request: StubChatRequest) =>
  JSON.stringify(request.messages.findLast(({ role }) => role === "user")?.content ?? "");
const allReported = (request: StubChatRequest) => JSON.stringify(request.messages).includes("All helpers have reported.");
const calledCheckBuild = (request: StubChatRequest) =>
  JSON.stringify(request.messages).includes('"name":"checkBuild"');
const orchestratorReply = (request: StubChatRequest) =>
  allReported(request) ? ORCHESTRATOR_REPLY : lastAsked(request).includes(QUESTION) ? ANSWER
    : lastAsked(request).includes(HELPER_QUESTION) ? "I answered the menu page." : STARTED_REPLY;

test.describe.serial("agent swarm run", () => {
  test.skip(!hasClerkCredentials(), "Needs CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY");

  const apiKey = `sk-e2e-swarm-${Date.now()}-wxyz`;
  const label = `Swarm ${Date.now()}`;
  let stub: Awaited<ReturnType<typeof startStubProvider>>;
  let page: Page;
  let keyId: Id<"aiProviderKeys"> | undefined;
  let projectId: Id<"projects"> | undefined;
  /** Set while a test needs busy workers: their model calls wait on it. */
  let workerGate: Promise<void> | undefined;
  /** Set while a test needs the menu's worker to ask the orchestrator first. */
  let menuAsks = false;

  test.beforeAll(async ({ browser }) => {
    stub = await startStubProvider(apiKey, {
      toolCall: (request) => {
        const role = stubRole(request);
        if (role === "orchestrator") return DELEGATE;
        if (menuAsks && ownedPath(request) === TASKS[1].path) return { name: "messageOrchestrator", arguments: { message: HELPER_QUESTION, question: true } };
        return writeOwnFile(request);
      },
      // The orchestrator answers a helper, and checks the build once, when both have reported; all else is a reply.
      followUp: (request) => {
        // The worker that asked first still has its file to write.
        if (stubRole(request) !== "orchestrator") return JSON.stringify(request.messages).includes('"name":"writeFiles"') ? undefined : writeOwnFile(request);
        if (allReported(request)) return calledCheckBuild(request) ? undefined : { name: "checkBuild", arguments: {} };
        const asked = lastAsked(request).includes(HELPER_QUESTION) && request.messages.at(-1)?.role === "user";
        return asked ? { name: "messageHelper", arguments: { helper: TASKS[1].id, message: HELPER_ANSWER } } : undefined;
      },
      reply: (request) => (stubRole(request) === "worker" ? `Wrote ${ownedPath(request)}.` : orchestratorReply(request)),
      // The one that asks is held after its question.
      hold: (request) => (stubRole(request) === "worker" && !(menuAsks && request.messages.length <= 2) ? workerGate : undefined),
    });
    page = await browser.newPage();
    await signIn(page);
    projectId = await (await userConvexClient(page)).mutation(api.projects.create, { name: `e2e-swarm-${Date.now()}` });

    const response = await page.request.post("/api/ai-providers", {
      data: { provider: "custom", apiKey, label, baseUrl: stub.baseUrl, modelIds: [STUB_MODEL] },
    });
    expect(response.status()).toBe(200);
    keyId = (await response.json()).keyId;
  });

  test.afterAll(async () => {
    const user = page && (await userConvexClient(page));
    if (keyId) await user.mutation(api.aiProviders.remove, { keyId }).catch(() => {});
    if (projectId) await user.mutation(api.projects.remove, { id: projectId }).catch(() => {});
    await page?.close();
    stub?.server.close();
  });

  /** Opens a new conversation, picks the stub model and Swarm, and sends the prompt; resolves to the send's body. */
  const sendSwarm = async () => {
    await page.goto(`/projects/${projectId}?engine=webcontainer`);
    // The dev-tools badge covers the composer's bottom-left corner.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await page.getByRole("button", { name: "New conversation" }).click();
    await expect(page.getByText(EMPTY_CHAT_TITLE)).toBeVisible();

    const trigger = page.getByRole("combobox", { name: "Agent model" });
    await trigger.click();
    await page.getByRole("group", { name: new RegExp(label) }).getByRole("option", { name: STUB_MODEL }).click();
    await expect(trigger).toContainText(STUB_MODEL);
    const modes = page.getByRole("radiogroup", { name: "Message mode" });
    await modes.getByRole("radio", { name: "Swarm" }).click();
    await expect(modes.getByRole("radio", { name: "Swarm" })).toBeChecked();

    const sent = page.waitForRequest((request) => request.url().endsWith("/api/messages") && request.method() === "POST");
    const input = page.getByPlaceholder("Describe a change or ask a question…");
    await input.fill(PROMPT);
    await input.press("Enter");
    return (await sent).postDataJSON() as { mode: string };
  };

  /** A helper's line in the open chat. */
  const line = (title: string, status: string) => page.getByRole("button", { name: `Open ${title}, ${status}`, exact: true });
  const windowOf = (title: string) => page.getByRole("region", { name: title, exact: true });

  test("the orchestrator delegates two pages and both workers finish with their files", async () => {
    test.setTimeout(240_000);
    const errors = collectConsoleErrors(page);
    expect((await sendSwarm()).mode).toBe("swarm");

    await expect(page.getByText(ORCHESTRATOR_REPLY)).toBeVisible({ timeout: 180_000 });
    for (const { title, path } of TASKS) {
      await line(title, "Done").click();
      const helper = windowOf(title);
      await expect(helper.getByText(`Build the ${title.toLowerCase()}.`)).toBeVisible();
      await expect(helper.getByText(`Wrote ${path}.`)).toBeVisible();
      await helper.getByRole("button", { name: "Back to orchestrator" }).click();
    }

    // Both files landed in the one file tree; the explorer lives on the Code tab.
    await page.getByRole("tab", { name: "Code" }).click();
    await page.getByRole("button", { name: "src", exact: true }).click();
    await page.getByRole("button", { name: "pages", exact: true }).click();
    for (const { path } of TASKS) {
      await expect(page.getByText(path.split("/").at(-1)!, { exact: true })).toBeVisible();
    }
    expect(errors.filter((error) => !error.includes("webcontainer-api.io"))).toEqual([]);
  });

  /** Sends a swarm whose workers are held at their first model call until `test` lets them go. */
  const withBusyWorkers = async (check: (release: () => void) => Promise<void>) => {
    let release!: () => void;
    workerGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await sendSwarm();
      for (const { title } of TASKS) {
        await expect(line(title, "Running")).toBeVisible({ timeout: 120_000 });
      }
      await expect(page.getByText(STARTED_REPLY)).toBeVisible({ timeout: 60_000 });
      await check(release);
    } finally {
      workerGate = undefined;
      release();
    }
  };

  test("the orchestrator answers a question while both workers are busy", async () => {
    test.setTimeout(240_000);
    await withBusyWorkers(async (release) => {
      // A helper is watched in its own window, and what is in the message box waits there.
      const input = page.getByPlaceholder("Describe a change or ask a question…");
      await input.fill("A draft for later");
      await line(TASKS[0].title, "Running").click();
      await expect(windowOf(TASKS[0].title).getByRole("button", { name: "Stop this helper" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(line(TASKS[0].title, "Running")).toBeFocused();
      await expect(input).toHaveValue("A draft for later");

      // Enter sends it straight to a swarm's orchestrator, without a choice first.
      await input.fill(QUESTION);
      await input.press("Enter");
      await expect(page.getByText(ANSWER)).toBeVisible({ timeout: 60_000 });
      for (const { title } of TASKS) {
        await expect(line(title, "Running")).toBeVisible();
      }

      // A helper goes on, and ends while its window is open.
      await line(TASKS[0].title, "Running").click();
      release();
      await expect(windowOf(TASKS[0].title).getByText(`Wrote ${TASKS[0].path}.`)).toBeVisible({ timeout: 60_000 });
      await page.keyboard.press("Escape");
      await expect(line(TASKS[0].title, "Done")).toBeFocused();

      await expect(page.getByText(ORCHESTRATOR_REPLY)).toBeVisible({ timeout: 120_000 });
      // What became of each helper stays in the chat, and opens its window.
      for (const { title } of TASKS) {
        const ended = page.getByRole("button", { name: `${title} finished`, exact: true });
        // The run folds when it ends, and shows the link twice until it has.
        await expect(ended).toHaveCount(1);
        await ended.click();
        await windowOf(title).getByRole("button", { name: "Back to orchestrator" }).click();
      }
    });
  });

  test("a helper asks the orchestrator, and has the answer while it works", async () => {
    test.setTimeout(240_000);
    menuAsks = true;
    try {
      await withBusyWorkers(async (release) => {
        const said = (words: string) => page.getByRole("button", { name: words, exact: true });
        await expect(said(`${TASKS[1].title} asks: ${HELPER_QUESTION}`)).toBeVisible({ timeout: 60_000 });
        await expect(said(`To ${TASKS[1].title}: ${HELPER_ANSWER}`)).toBeVisible({ timeout: 60_000 });
        for (const { title } of TASKS) {
          await expect(line(title, "Running")).toBeVisible();
        }
        release();
        await expect(page.getByText(ORCHESTRATOR_REPLY)).toBeVisible({ timeout: 120_000 });
        // The answer reached the helper that asked, and no other.
        const heard = stub.requests.filter((request) => stubRole(request) === "worker" && JSON.stringify(request.messages).includes(HELPER_ANSWER));
        expect([...new Set(heard.map(ownedPath))]).toEqual([TASKS[1].path]);
      });
    } finally {
      menuAsks = false;
    }
  });

  test("Stop ends a waiting orchestrator and its workers", async () => {
    test.setTimeout(240_000);
    await withBusyWorkers(async () => {
      await page.getByRole("button", { name: "Stop", exact: true }).click();
      for (const { title } of TASKS) {
        await expect(line(title, "Cancelled")).toBeVisible({ timeout: 60_000 });
      }
    });
  });

  // ponytail: the kill switch (`SWARM_ENABLED`) is a Convex env var the e2e run can't flip; unit tests cover it.
  test.skip("the Swarm toggle is hidden when SWARM_ENABLED is off", () => {});
});
