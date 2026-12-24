import { expect, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { userConvexClient } from "./convex-client";

/** The chat empty state's title: projects with files get "Continue building <name>" (#312). */
export const EMPTY_CHAT_TITLE = /^(What do you want to build\?|Continue building .+)$/;

export const hasInternalKey = () => Boolean(process.env.CODENAYA_CONVEX_INTERNAL_KEY);

/** A pasted Vite error: long unbroken paths plus a code frame. */
export const MULTI_LINE_MESSAGE = `The preview stopped working:

[plugin:vite:import-analysis] Failed to resolve import "@/pages/index" from "src/main.tsx". Does the file exist?
/home/user/app/src/main.tsx:3:17
1  |  import React from "react";
2  |  import { createRoot } from "react-dom/client";
3  |  import Home from "@/pages/index";
   |                    ^
4  |  import "./index.css";
5  |  createRoot(document.getElementById("root")!).render(<React.StrictMode><Home /></React.StrictMode>);
    at TransformPluginContext._formatError (file:///home/user/app/node_modules/vite/dist/node/chunks/dep-BWSbWtLw.js:49257:41)
    at TransformPluginContext.error (file:///home/user/app/node_modules/vite/dist/node/chunks/dep-BWSbWtLw.js:49252:16)
    at normalizeUrl (file:///home/user/app/node_modules/vite/dist/node/chunks/dep-BWSbWtLw.js:64199:23)`;

export const LONG_SINGLE_LINE_MESSAGE = `Use this asset https://example.com/${"very-long-path-segment-".repeat(12)}hero.png and this token ${"a".repeat(240)} please.`;

const READ_FILES = [
  "vite.config.ts", "src/main.tsx", "src/pages/index.tsx", "package.json", "tsconfig.json",
  "src/lib/index.ts", "src/hooks/useTypewriter.ts", "index.html", "tsconfig.node.json",
  "src/index.css", "src/App.tsx", "src/components/ui/button.tsx",
  "src/components/ui/input.tsx", "src/components/ui/separator.tsx", "src/lib/utils.ts",
  "tsconfig.app.json", "components.json",
];

const ASSISTANT_MARKDOWN = `Fixed the import. The landing page lives at \`src/pages/index.tsx\`, see https://vitejs.dev/guide/features.html#${"anchor-".repeat(20)}end for details.

1. Install the dependencies
2. Add the pricing section
   - Keep the bullet marker
3. Run the dev server

\`\`\`ts
export default defineConfig({ plugins: [react()], resolve: { alias: { "@": path.resolve(__dirname, "./src"), "~components": path.resolve(__dirname, "./src/components") } } });
\`\`\``;

const fileSteps = (now: number) => [
  { id: "list", kind: "tool" as const, tool: "listFiles", targets: ["src"], status: "done" as const, startedAt: now, endedAt: now },
  ...READ_FILES.map((path, index) => ({
    id: `read-${index}`,
    kind: "tool" as const,
    tool: "readFiles",
    targets: [path],
    status: "done" as const,
    startedAt: now,
    endedAt: now,
  })),
];

/** The transcript scroller scrolls vertically only: no horizontal scrollbar, ever. */
export const chatScrollsHorizontally = (page: Page) =>
  page.locator('[role="log"]').evaluate((log) => {
    const scroller = Array.from(log.querySelectorAll("*")).find(
      (element) => /auto|scroll/.test(getComputedStyle(element).overflowY),
    );
    return (
      !scroller ||
      getComputedStyle(scroller).overflowX !== "hidden" ||
      scroller.scrollWidth > scroller.clientWidth + 1
    );
  });

/**
 * Seeds a fresh conversation (it becomes the active one) with long user
 * messages, a finished run with an error step and a live run with many reads.
 * Returns a cleanup that stops the live run.
 */
export const seedOverflowConversation = async (page: Page, projectId: string) => {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY!;
  const user = await userConvexClient(page);
  const system = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
  const project = projectId as Id<"projects">;
  const conversationId = await user.mutation(api.conversations.create, {
    projectId: project,
    title: `Overflow check ${Date.now()}`,
  });
  const create = (role: "user" | "assistant", content: string, status?: "processing" | "completed") =>
    system.mutation(api.system.createMessage, { internalKey, conversationId, projectId: project, role, content, status });
  const now = Date.now();

  await create("user", LONG_SINGLE_LINE_MESSAGE);
  // A model label makes the finished run's header long enough to truncate (#264).
  const done = await system.mutation(api.system.createMessage, {
    internalKey,
    conversationId,
    projectId: project,
    role: "assistant",
    content: "",
    status: "processing",
    runModel: { modelId: "gemini-2.5-pro", label: "Google · Gemini 2.5 Pro" },
  });
  await system.mutation(api.system.upsertMessageSteps, {
    internalKey,
    messageId: done,
    steps: [
      ...fileSteps(now),
      { id: "edit", kind: "tool", tool: "updateFile", targets: ["src/main.tsx"], status: "error", error: `Patch failed: ${"no match for the search block ".repeat(6)}`, startedAt: now, endedAt: now },
    ],
  });
  await system.mutation(api.system.updateMessageContent, { internalKey, messageId: done, content: ASSISTANT_MARKDOWN });

  await create("user", MULTI_LINE_MESSAGE);
  const live = await create("assistant", "", "processing");
  await system.mutation(api.system.upsertMessageSteps, { internalKey, messageId: live, steps: fileSteps(now) });

  return () =>
    system.mutation(api.system.updateMessageStatus, { internalKey, messageId: live, status: "cancelled" });
};

/** Entry animations ("fade-up") running or held in the chat transcript. */
export const chatEntryAnimations = (page: Page) =>
  page.locator('[role="log"]').evaluate(
    (log) =>
      log
        .getAnimations({ subtree: true })
        .filter((animation) => (animation as CSSAnimation).animationName === "fade-up").length,
  );

/** Drags the chat/editor sash so the chat panel is `width` px wide (desktop layout). */
export const setChatPanelWidth = async (page: Page, width: number) => {
  // The panel root, not the transcript: an empty chat renders no [role="log"].
  const panel = page.getByTestId("chat-panel");
  const sash = page.locator('[class*="sash-module_sash"]').first();
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = (await panel.boundingBox())!.width;
    if (Math.abs(current - width) <= 2) return;
    const box = (await sash.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + (width - current), y, { steps: 5 });
    await page.mouse.up();
  }
  expect(Math.abs((await panel.boundingBox())!.width - width)).toBeLessThanOrEqual(2);
};

/**
 * Elements of the chat transcript that stick out of it horizontally. Content
 * inside its own clipping or scrolling box (a code block) is that box's
 * business, so only the box itself is checked.
 */
export const chatOverflow = (page: Page) =>
  page.locator('[role="log"]').evaluate((log) => {
    const bounds = log.getBoundingClientRect();
    const offenders: string[] = [];
    const visit = (element: Element) => {
      for (const child of Array.from(element.children)) {
        const rect = child.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)) {
          offenders.push(`${child.tagName.toLowerCase()}.${String(child.className).slice(0, 60)} [${Math.round(rect.left)}, ${Math.round(rect.right)}]`);
        }
        if (getComputedStyle(child).overflowX === "visible") visit(child);
      }
    };
    // The transcript scroller itself is the first clipping box.
    const scroller = Array.from(log.querySelectorAll("*")).find(
      (element) => /auto|scroll/.test(getComputedStyle(element).overflowY),
    );
    visit(scroller ?? log);
    return offenders;
  });

/**
 * Seeds a fresh conversation (it becomes the active one) with a finished run
 * that thought for 4s, used a skill and edited `index.html` (the preview
 * fixture's one file), followed by a live run. Returns a cleanup that stops
 * the live run.
 */
export const seedRunConversation = async (page: Page, projectId: string) => {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY!;
  const user = await userConvexClient(page);
  const system = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
  const project = projectId as Id<"projects">;
  const conversationId = await user.mutation(api.conversations.create, {
    projectId: project,
    title: `Run block ${Date.now()}`,
  });
  const create = (role: "user" | "assistant", content: string, status?: "processing" | "completed") =>
    system.mutation(api.system.createMessage, { internalKey, conversationId, projectId: project, role, content, status });
  const now = Date.now();
  const tool = (id: string, name: string, targets: string[], status: "done" | "running" = "done") => ({
    id, kind: "tool" as const, tool: name, targets, status, startedAt: now, endedAt: status === "done" ? now : undefined,
  });

  await create("user", "Add a pricing section to the home page");
  const done = await create("assistant", "", "processing");
  await system.mutation(api.system.upsertMessageSteps, {
    internalKey,
    messageId: done,
    steps: [
      { id: "think", kind: "thinking", text: "The page is a single index.html.", status: "done", startedAt: now - 4000, endedAt: now },
      tool("skill", "loadSkill", ["frontend-design"]),
      tool("read", "readFiles", ["index.html"]),
      tool("create", "createFiles", ["src/pricing.css"]),
      tool("edit", "updateFile", ["index.html"]),
    ],
  });
  await system.mutation(api.system.updateMessageContent, { internalKey, messageId: done, content: "Added a pricing section." });

  await create("user", "Now add a FAQ");
  const live = await create("assistant", "", "processing");
  await system.mutation(api.system.upsertMessageSteps, {
    internalKey,
    messageId: live,
    steps: [tool("live-read", "readFiles", ["index.html"]), tool("live-edit", "updateFile", ["index.html"], "running")],
  });

  return () =>
    system.mutation(api.system.updateMessageStatus, { internalKey, messageId: live, status: "cancelled" });
};

/**
 * Seeds a fresh conversation (it becomes the active one) with a live swarm
 * run: one lead with two children, plus a direct worker (done/running/queued). Returns the
 * mutations a spec needs to move it along.
 */
export const seedSwarmConversation = async (page: Page, projectId: string) => {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY!;
  const user = await userConvexClient(page);
  const system = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
  const project = projectId as Id<"projects">;
  // Reused Clerk users can retain an earlier platform seed after a failed spec.
  // Only stop this fixture's messages; leave other runs owned by the user alone.
  for (const owned of await user.query(api.projects.get, {})) {
    const conversations = await user.query(api.conversations.getByProject, { projectId: owned._id });
    const seeded = new Set(conversations.filter((conversation) => conversation.title.startsWith("Swarm board ")).map((conversation) => conversation._id));
    if (seeded.size === 0) continue;
    const processing = await system.query(api.system.getProcessingMessages, { internalKey, projectId: owned._id });
    for (const message of processing) {
      if (message.mode === "swarm" && seeded.has(message.conversationId)) {
        await system.mutation(api.system.updateMessageStatus, { internalKey, messageId: message._id, status: "cancelled" });
      }
    }
  }
  const conversationId = await user.mutation(api.conversations.create, {
    projectId: project,
    title: `Swarm board ${Date.now()}`,
  });
  await system.mutation(api.system.createMessage, {
    internalKey, conversationId, projectId: project, role: "user", content: "Build a landing page",
  });
  const messageId = await system.mutation(api.system.createMessage, {
    internalKey,
    conversationId,
    projectId: project,
    role: "assistant",
    content: "",
    status: "processing",
    mode: "swarm",
    runModel: { modelId: "claude-sonnet-5-5", label: "Anthropic · Sonnet 5.5" },
  });
  const now = Date.now();
  const worker = (taskId: string, title: string, path: string) => ({
    taskId, role: "worker" as const, title, brief: `Build the ${title.toLowerCase()}`, ownedPaths: [path],
    modelId: "claude-haiku-5-5", model: "Haiku 5.5",
  });
  const leadTask = { ...worker("sections", "Page sections", "src/sections"), role: "sub-orchestrator" as const, modelId: "claude-sonnet-5-5", model: "Sonnet 5.5" };
  const tasks = [leadTask, worker("footer", "Footer", "src/footer.tsx")];
  // As the run records it: one target per task, its title, in plan order.
  await system.mutation(api.system.upsertMessageSteps, {
    internalKey,
    messageId,
    steps: [{ id: "delegate", kind: "tool", tool: "delegateTasks", targets: tasks.map((task) => task.title), status: "done", startedAt: now, endedAt: now }],
  });
  // BYOK fixture rows exercise depth 2 regardless of SWARM_PLATFORM_MAX_DEPTH.
  const [lead] = await system.mutation(api.agentTasks.createTasks, { internalKey, messageId, projectId: project, tasks, byok: true });
  await system.mutation(api.agentTasks.startTask, { internalKey, agentTaskId: lead, parentMessageId: messageId, projectId: project });
  const [hero, pricing] = await system.mutation(api.agentTasks.createTasks, {
    internalKey, messageId, projectId: project, byok: true,
    tasks: [worker("sections/hero", "Hero section", "src/sections/hero.tsx"), worker("sections/pricing", "Pricing table", "src/sections/pricing.tsx")]
      .map((task) => ({ ...task, parentTaskId: leadTask.taskId })),
  });
  for (const agentTaskId of [hero, pricing]) {
    await system.mutation(api.agentTasks.startTask, { internalKey, agentTaskId, parentMessageId: messageId, projectId: project });
  }
  const write = (path: string, status: "done" | "running") => ({
    id: `write-${path}`, kind: "tool" as const, tool: "createFiles", targets: [path], status, startedAt: now, endedAt: status === "done" ? now : undefined,
  });
  await system.mutation(api.agentTasks.upsertTaskSteps, { internalKey, agentTaskId: hero, steps: [write("src/sections/hero.tsx", "done"), write("src/components/admin/dashboard/ReservationsManagerPanel.tsx", "done")] });
  await system.mutation(api.agentTasks.finishTask, { internalKey, agentTaskId: hero, status: "done", summary: "Added the hero section.", selfCheck: "scoped-ok" });
  await system.mutation(api.agentTasks.upsertTaskSteps, { internalKey, agentTaskId: pricing, steps: [write("src/sections/pricing.tsx", "running")] });

  return {
    conversationId,
    finishPricing: async () => {
      await system.mutation(api.agentTasks.upsertTaskSteps, { internalKey, agentTaskId: pricing, steps: [write("src/sections/pricing.tsx", "done")] });
      await system.mutation(api.agentTasks.finishTask, { internalKey, agentTaskId: pricing, status: "done", selfCheck: "skipped (limit of 2 per run reached)" });
    },
    cancel: () => system.mutation(api.system.updateMessageStatus, { internalKey, messageId, status: "cancelled" }),
  };
};
