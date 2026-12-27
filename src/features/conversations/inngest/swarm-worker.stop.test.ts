/// <reference types="vite/client" />
/**
 * One helper stopped by the user (`agentTasks.stopTask`) while it works: the real worker under the
 * driver, against the real Convex functions.
 */

import { getFunctionName } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({ convex: client }));
vi.mock("../swarm-sandbox", async (original) => ({
  ...(await original<typeof import("../swarm-sandbox")>()), selfCheckWorker: async () => null,
}));

import { PRICED_CATALOG } from "@/features/ai-providers/server/active-platform.mock";
import { api } from "../../../../convex/_generated/api";
import schema from "../../../../convex/schema";
import { drive, text, toolCall } from "./process-message.driver";
import { swarmWorker } from "./swarm-worker";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const OWNER = "user_alice";
const WRITE = {
  data: {
    ...toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content: "export default () => null;\n" }] }),
    usage: { prompt_tokens: 1_000, completion_tokens: 1_000 },
  },
};

const setup = async () => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: OWNER, updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    const messageId = await ctx.db.insert("messages", {
      projectId, conversationId, role: "assistant", content: "", status: "processing", mode: "swarm",
      runModel: { modelId: "x-ai/grok-4.7", label: "Grok" },
    });
    return { projectId, messageId };
  });
  const [agentTaskId] = await t.mutation(api.agentTasks.createTasks, {
    internalKey: "ik", ...ids,
    tasks: [{
      taskId: "pages", role: "worker", title: "Pages", brief: "Build the home page.", ownedPaths: ["src/pages"],
      modelId: "x-ai/grok-4.7", model: "Grok",
    }],
  });
  client.query.mockImplementation((ref, args) =>
    getFunctionName(ref) === "platformCatalog:getForServer" ? PRICED_CATALOG : t.query(ref, args));
  client.mutation.mockImplementation((ref, args) => t.mutation(ref, args));
  const stop = () => t.withIdentity({ subject: OWNER }).mutation(api.agentTasks.stopTask, { agentTaskId });
  const run = () => drive({ modelId: "x-ai/grok-4.7" }, [WRITE, { data: text("Built it.") }], "", {
    parentMessageId: ids.messageId, projectId: ids.projectId, agentTaskId, ownerId: OWNER, planOverview: "",
  }, { fn: swarmWorker });
  const row = () => t.run((ctx) => ctx.db.get("agentTasks", agentTaskId));
  return { t, stop, run, row };
};

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it.each(["", "true"])("ends at its next model call and reports the files it wrote (credit limits: %j)", async (limits) => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", limits);
  const { t, stop, run, row } = await setup();
  // The click lands while the first model call runs: its answer still counts, and its file is still written.
  client.mutation.mockImplementation(async (ref, args) => {
    const result = await t.mutation(ref, args);
    if (getFunctionName(ref) === "credits:startModelCall") await stop();
    return result;
  });
  const outcome = await run();

  expect(outcome.finalType).toBe("function-resolved");
  expect(outcome.inferenceBodies).toHaveLength(1);
  expect(outcome.data).toMatchObject({ status: "unfinished", writtenPaths: ["src/pages/home.tsx"] });
  // Its own finish doesn't overwrite the stop; the write that ended after it is on the board.
  const stopped = await row();
  // With what it wrote, which says that it has ended.
  expect(stopped).toMatchObject({ status: "error", stoppedByUser: true, error: "You stopped this helper.", writtenPaths: ["src/pages/home.tsx"] });
  expect(stopped?.summary).toBeUndefined();
  expect(stopped?.steps).toContainEqual(expect.objectContaining({ tool: "writeFiles", status: "done" }));
  // The call it was on is charged as usual, and left open nowhere.
  expect(await t.run((ctx) => ctx.db.query("creditLedger").take(5))).toMatchObject([{ inputTokens: 1_000, outputTokens: 1_000 }]);
  expect(await t.run((ctx) => ctx.db.query("openModelCalls").take(5))).toEqual([]);
});

it.each(["", "true"])("makes no model call when it was stopped while it waited (credit limits: %j)", async (limits) => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", limits);
  const { stop, run, row } = await setup();
  await stop();
  const outcome = await run();
  expect(outcome).toMatchObject({ finalType: "function-resolved", inferenceBodies: [], data: { status: "error", writtenPaths: [] } });
  expect(await row()).toMatchObject({ status: "error", stoppedByUser: true, writtenPaths: [] });
});
