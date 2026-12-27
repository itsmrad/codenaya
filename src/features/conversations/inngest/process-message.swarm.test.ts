/**
 * Swarm mode in a real `processMessage` run: the orchestrator delegates once
 * through delegateTasks, then integrates, checks the build and completes like
 * any build run. The helpers here have reported before its next turn; what it
 * does while they work is in process-message.open-swarm.test.ts.
 */

import { createHash } from "node:crypto";

import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  entitlement: vi.fn(),
  mcp: vi.fn(),
  executeMcp: vi.fn(),
  seedSwarmSnapshot: vi.fn(),
  cleanupSwarmSandboxes: vi.fn(),
}));

vi.mock("../swarm-sandbox", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  seedSwarmSnapshot: mocks.seedSwarmSnapshot,
  cleanupSwarmSandboxes: mocks.cleanupSwarmSandboxes,
}));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation, undefined, mocks.entitlement) } };
});

// A small orchestrator budget keeps the capped run fast; no other test here gets near it.
vi.mock("./constants", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  MAX_SWARM_ORCHESTRATOR_STEPS: 12,
}));

vi.mock("@/features/integrations/server/mcp/build-agent-tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/integrations/server/mcp/build-agent-tools")>()),
  buildMcpAgentTools: mocks.mcp,
}));

import { withEnvPlatform } from "@/features/ai-providers/server/active-platform.mock";
import { RELAY_FAILED } from "@/features/ai-providers/server/relay-claim";

import { createTool } from "@inngest/agent-kit";
import { z } from "zod";

import { PLATFORM_UNAVAILABLE_MESSAGE } from "@/features/billing/credits";
import { refusedRunReply } from "../failed-run-reply";
import { inngest } from "@/inngest/client";
import { mergeMessageSteps } from "../../../../convex/messageSteps";
import type { AgentStep } from "../agent-steps";
import { swarmHeader, swarmSoloReason } from "../swarm-status";
import { BUILD_NOT_BUILT_NOTE } from "./build-check-gate";
import { HELPER_NEWS_NOTE, INTEGRATE_NOTE, MAX_SWARM_ORCHESTRATOR_STEPS, STEP_BUDGET_NOTE, SWARM_DELEGATE_NUDGE, SWARM_ORCHESTRATOR_NOTE, WRITE_BATCH_FILES } from "./constants";
import { FOUNDATION_MAX_STEPS } from "../constants";
import { MAX_FORCED_DELEGATIONS } from "./lib/swarm-run";
import { drive, text, toolCall } from "./process-message.driver";

let swarmEnabled: boolean;
let projectFiles: Array<Record<string, unknown>>;
let recentMessages: Array<Record<string, unknown>>;
let stoppedTasks: Array<Record<string, unknown>>;
/** How each helper ends, in the order of the plan. */
let ends: Array<{ status: string; summary: string; writtenPaths: string[]; stoppedWorkers?: string[] }>;

const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: "Existing chat" }),
  "system:getRecentMessages": () => recentMessages,
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => projectFiles,
  "files:getBuildFiles": () => [],
  "system:getEnvVarsForSandbox": () => [],
  "system:getProjectSkills": () => [],
  "agentTasks:listStopped": () => stoppedTasks,
  "swarm:getSwarmSettings": () => ({ enabled: swarmEnabled, platformMaxDepth: 2 }),
};

const MUTATIONS: Record<string, (args: Record<string, unknown>) => unknown> = {
  "agentTasks:createTasks": ({ tasks }) => (tasks as unknown[]).map((_, i) => `task_${i}`),
  "helperReports:read": () => readReports(),
  "system:createFolder": ({ name }) => `folder_${name}`,
  "system:createFiles": ({ files }) => (files as { name: string }[]).map(({ name }) => ({ name, fileId: `f_${name}` })),
};

/** Every helper of the plan that was accepted, ended. */
const readReports = () => ({
  open: [],
  reports: (mutationArgs("agentTasks:createTasks").at(-1).tasks as Array<{ taskId: string; title: string; ownedPaths: string[] }>)
    .map(({ taskId, title, ownedPaths }, i) => ({ taskId, title, ownedPaths, stoppedWorkers: [], ...ends[i] })),
});

const PLAN = {
  tasks: [
    { id: "pages", title: "Pages", brief: "Build the home page.", ownedPaths: ["src/pages/"] },
    { id: "nav", title: "Navigation", brief: "Build the nav bar.", ownedPaths: ["src/components/nav.tsx"] },
  ],
};
const DONE = { status: "done", summary: "Built the pages.\nNEEDS: add react-router-dom", writtenPaths: ["src/pages/home.tsx"] };
const NAV_DONE = { status: "done", summary: "Built the nav.", writtenPaths: ["src/components/nav.tsx"] };
const TIMED_OUT = { status: "error", summary: "The worker failed or timed out.", writtenPaths: [] };

interface ChatBody {
  messages: Array<{ role: string; content: unknown }>;
  tools?: Array<{ function: { name: string } }>;
}

const codingRequests = (bodies: unknown[]) =>
  (bodies as ChatBody[]).filter((body) => body.messages[0]?.role === "system" && body.tools);
/** The tool results the orchestrator saw, in order. */
const toolResults = (bodies: unknown[]) =>
  (codingRequests(bodies).at(-1)?.messages ?? []).filter((m) => m.role === "tool")
    .map((m) => String((JSON.parse(String(m.content)) as { data: unknown }).data));
/** What the orchestrator was told of its helpers. */
const news = (bodies: unknown[]) => codingRequests(bodies).at(-1)!.messages
  .map(({ content }) => String(content)).find((content) => content.startsWith(HELPER_NEWS_NOTE)) ?? "";
/** What each helper was started with. */
const started = () => vi.mocked(inngest.send).mock.calls.flatMap(([events]) => events as unknown as Array<{ name: string; data: Record<string, unknown> }>)
  .filter(({ name }) => name === "agent-task/run").map(({ data }) => data);
/** Every delegation turn (forced or nudged; this route is nudged, see `toolForcing`), in order. */
const forcedRequests = (bodies: unknown[]) =>
  codingRequests(bodies).filter((body) => JSON.stringify(body.messages.at(-1)).includes(SWARM_DELEGATE_NUDGE));
const mutationArgs = (name: string) =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);

const PIZZERIA = "Build a pizzeria site with home, menu, about and contact pages";

const swarm = (inferences: Parameters<typeof drive>[1], helpers: typeof ends, cancelWhen?: () => boolean, prompt = PIZZERIA) => {
  ends = helpers;
  return drive({ modelId: "x-ai/grok-4.7" }, inferences, prompt, { mode: "swarm", ownerId: "user_1" }, { cancelWhen });
};

/** A run whose helpers were created before ADR 0027: it awaits them. */
const oldSwarm = (inferences: Parameters<typeof drive>[1], invokeResults: unknown[]) => {
  const id = createHash("sha1").update("create-agent-tasks").digest("hex");
  return drive({ modelId: "x-ai/grok-4.7" }, inferences, PIZZERIA, { mode: "swarm", ownerId: "user_1" }, {
    invokeResults, initialStepState: { [id]: { id, data: ["task_0", "task_1"] } },
  });
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.stubEnv("E2B_API_KEY", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  swarmEnabled = true;
  projectFiles = [];
  recentMessages = [];
  stoppedTasks = [];
  vi.spyOn(inngest, "send").mockResolvedValue({ ids: [] });
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  ends = [];
  mocks.mutation.mockImplementation(async (ref, args) => MUTATIONS[getFunctionName(ref)]?.(args) ?? null);
  mocks.executeMcp.mockResolvedValue("Ran MCP tool.");
  mocks.mcp.mockImplementation(async () => ({
    tools: [], connectedSummaries: [], connectedServices: [], warnings: [], baselinesToRecord: [], reauthConnectionIds: [],
  }));
});

describe("processMessage swarm mode", () => {
  it("ends an orchestrator that never stops with a summary at its own, lower step limit", async () => {
    const outcome = await swarm([
      { data: toolCall("delegateTasks", PLAN) },
      ...Array.from({ length: MAX_SWARM_ORCHESTRATOR_STEPS - 2 }, (_, turn) => ({ data: toolCall("listFiles", { turn }) })),
      { data: text("**What was built:** part of it.") },
    ], [DONE, NAV_DONE]);

    const requests = codingRequests(outcome.inferenceBodies);
    expect(requests).toHaveLength(MAX_SWARM_ORCHESTRATOR_STEPS);
    expect(requests.at(-1)?.messages.at(-1)).toEqual({ role: "user", content: STEP_BUDGET_NOTE });
  });

  it.each<[string, () => string, { data: ReturnType<typeof toolCall> }[], typeof ends]>([
    ["the request is too small to split", () => "Fix the typo in the title", [], []],
    ["swarm was switched off after the send", () => { swarmEnabled = false; return PIZZERIA; }, [], []],
    ["no valid plan came back", () => PIZZERIA, [
      ...Array.from({ length: FOUNDATION_MAX_STEPS }, (_, i) => ({ data: toolCall("listFiles", { foundation: i }) })),
      ...Array.from({ length: MAX_FORCED_DELEGATIONS }, () => ({ data: toolCall("delegateTasks", { tasks: [] }) })),
    ], []],
    ["another swarm already runs", () => {
      const createTasks = () => { throw new ConvexError({ code: "CONFLICT", message: "busy" }); };
      mocks.mutation.mockImplementation(async (ref, args) => getFunctionName(ref) === "agentTasks:createTasks" ? createTasks() : MUTATIONS[getFunctionName(ref)]?.(args) ?? null);
      return PIZZERIA;
    }, [{ data: toolCall("delegateTasks", PLAN) }], []],
    ["every worker failed", () => PIZZERIA, [{ data: toolCall("delegateTasks", PLAN) }], [TIMED_OUT, TIMED_OUT]],
  ])("keeps a normal build's step limit when the run builds solo: %s", async (_, prompt, refused, workers) => {
    const turns = MAX_SWARM_ORCHESTRATOR_STEPS + 2;
    const outcome = await swarm([
      ...refused,
      ...Array.from({ length: turns - refused.length }, (_, turn) => ({ data: toolCall("listFiles", { turn }) })),
      { data: text("Done.") },
    ], workers, undefined, prompt());

    expect(outcome.finalType).toBe("function-resolved");
    expect(codingRequests(outcome.inferenceBodies)).toHaveLength(turns + 1);
    expect(JSON.stringify(outcome.inferenceBodies)).not.toContain(STEP_BUDGET_NOTE);
  });

  it("hands every worker the project's instruction sections it built, and nothing when there are none", async () => {
    projectFiles = [{ _id: "readme", name: "README.md", type: "file" }];
    const turns = () => [
      { data: toolCall("delegateTasks", PLAN) }, { data: toolCall("checkBuild") }, { data: text("Built it.") },
    ];
    const guidance = () => started().map(({ projectGuidance }) => projectGuidance);
    await swarm(turns(), [DONE, NAV_DONE]);
    expect(guidance()).toEqual([undefined, undefined]);
    vi.mocked(inngest.send).mockClear();

    projectFiles = [{ _id: "agents", name: "AGENTS.md", type: "file" }];
    mocks.query.mockImplementation(async (ref) => {
      const name = getFunctionName(ref);
      if (name === "system:getProjectById") return { ownerId: "user_1", instructions: "Prices in INR." };
      if (name === "system:getFileById") return { _id: "agents", type: "file", content: "Use tabs." };
      return QUERIES[name]?.();
    });
    const outcome = await swarm(turns(), [DONE, NAV_DONE]);
    const [pages, nav] = guidance();
    expect(pages).toContain("<project_instructions>\nPrices in INR.\n</project_instructions>");
    expect(pages).toContain("<repository_instructions>\n> Use tabs.\n</repository_instructions>");
    expect(nav).toBe(pages);
    expect(String(codingRequests(outcome.inferenceBodies)[0].messages[0].content)).toContain(pages);
  });

  it("delegates once, checks the build and completes on the workers' writes alone", async () => {
    const outcome = await swarm([
      { data: toolCall("delegateTasks", PLAN) },
      { data: toolCall("checkBuild") },
      { data: text("**What was built:** a site.") },
    ], [DONE, NAV_DONE]);

    expect(outcome.finalType).toBe("function-resolved");
    const [first] = codingRequests(outcome.inferenceBodies);
    expect(first.tools?.map((tool) => tool.function.name)).toContain("delegateTasks");
    expect(first.tools?.map((tool) => tool.function.name)).not.toContain("setEnvVar");
    expect(String(first.messages[0].content)).toContain("## Swarm mode");
    // The orchestrator sees the real multi-page request, and no blanket "too small to split" escape hatch.
    expect(JSON.stringify(first.messages)).toContain(PIZZERIA);
    expect(String(first.messages[0].content)).toContain("never too small to split");
    expect(String(first.messages[0].content)).not.toContain("If the work is too small to split");

    expect(mutationArgs("agentTasks:createTasks")).toEqual([expect.objectContaining({
      messageId: "m1",
      projectId: "p1",
      tasks: [
        expect.objectContaining({ taskId: "pages", role: "worker", ownedPaths: ["src/pages"], modelId: expect.any(String) }),
        expect.objectContaining({ taskId: "nav", role: "worker", ownedPaths: ["src/components/nav.tsx"] }),
      ],
    })]);
    // Each owned path's parent folders exist before any worker starts; the path itself is its owner's.
    expect(mutationArgs("system:createFolder").map(({ name }) => name)).toEqual(["src", "components"]);
    expect(outcome.invocations).toEqual([]);
    expect(started()).toEqual([
      expect.objectContaining({ agentTaskId: "task_0", parentMessageId: "m1", ownerId: "user_1", siblingOwnedPaths: ["src/components/nav.tsx"] }),
      expect.objectContaining({ agentTaskId: "task_1", siblingOwnedPaths: ["src/pages"] }),
    ]);
    expect(toolResults(outcome.inferenceBodies)[0]).toMatch(/^Started 2 helpers: Pages, Navigation\./);

    const report = news(outcome.inferenceBodies);
    expect(report).toContain(INTEGRATE_NOTE);
    expect(report).toContain("## pages: Pages (done)\nFiles written: src/pages/home.tsx");
    expect(report).toContain("NEEDS: add react-router-dom");
    expect(report).toContain("## nav: Navigation (done)");
    // The run block counts one target per task.
    const recorded = mutationArgs("system:upsertMessageSteps").flatMap(({ steps }) => steps as Array<{ tool?: string; targets?: string[] }>);
    expect(recorded.find((step) => step.tool === "delegateTasks")?.targets).toEqual(["Pages", "Navigation"]);
    // Worker writes are the run's writes: with no sandbox to build in, the reply says it's unverified.
    expect(mutationArgs("system:createFiles")).toEqual([]);
    expect(String(mutationArgs("system:updateMessageContent").at(-1)?.content)).toContain(BUILD_NOT_BUILT_NOTE);
  });

  it("hands the lead's design direction to every worker, and still runs a call recorded without one", async () => {
    const plan = { ...PLAN, design: "Ledger: petrol on white. Ban: no purple." };
    const outcome = await swarm([
      { data: toolCall("delegateTasks", plan) }, { data: toolCall("checkBuild") }, { data: text("Built it.") },
    ], [DONE, NAV_DONE]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(started()).toMatchObject([{ design: plan.design }, { design: plan.design }]);

    vi.mocked(inngest.send).mockClear();
    await swarm([
      { data: toolCall("delegateTasks", PLAN) }, { data: toolCall("checkBuild") }, { data: text("Built it.") },
    ], [DONE, NAV_DONE]);
    expect(started()).toHaveLength(2);
    for (const event of started()) expect(event).not.toHaveProperty("design");
  });

  it("runs a sub-orchestrator on Sonnet beside a worker", async () => {
    mocks.query.mockImplementation(withEnvPlatform(async (ref) => QUERIES[getFunctionName(ref)]?.(), () => ({
      models: ["x-ai/grok-4.7", "anthropic/claude-haiku-5.5", "anthropic/claude-sonnet-5.5"].map((id) => ({
        id, name: id, vendor: "a", provider: "openrouter", providerModelId: id, vision: false, tools: "reported",
        pricing: { mode: "blended", usdPerMTok: 1 }, access: "everyone", hidden: id !== "x-ai/grok-4.7",
      })),
      defaultModelId: "x-ai/grok-4.7",
      utilityModelId: "x-ai/grok-4.7",
    })));
    const plan = { tasks: [{ ...PLAN.tasks[0], role: "sub-orchestrator" }, PLAN.tasks[1]] };
    const outcome = await swarm([
      { data: toolCall("delegateTasks", plan) },
      { data: toolCall("checkBuild") },
      { data: text("Done.") },
    ], [{ ...DONE, writtenPaths: ["src/pages/home.tsx", "src/pages/about.tsx"] }, NAV_DONE]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(mutationArgs("agentTasks:createTasks")[0].tasks).toEqual([
      expect.objectContaining({ taskId: "pages", role: "sub-orchestrator", modelId: "anthropic/claude-sonnet-5.5" }),
      expect.objectContaining({ taskId: "nav", role: "worker", modelId: "anthropic/claude-haiku-5.5" }),
    ]);
    expect(started()).toMatchObject([{ agentTaskId: "task_0", depth: 1 }, { agentTaskId: "task_1", depth: 1 }]);
    expect(news(outcome.inferenceBodies)).toContain("Files written: src/pages/home.tsx, src/pages/about.tsx");
  });

  it("delegates a plan with a detailed 5000-character brief (#646)", async () => {
    const brief = `Build the home page. ${"Match the dental clinic's tone and layout. ".repeat(120)}`.slice(0, 4999) + ".";
    const plan = { tasks: [{ ...PLAN.tasks[0], brief }, PLAN.tasks[1]] };
    const outcome = await swarm([
      { data: toolCall("delegateTasks", plan) },
      { data: toolCall("checkBuild") },
      { data: text("Done.") },
    ], [DONE, NAV_DONE]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(mutationArgs("agentTasks:createTasks")[0].tasks).toEqual([
      expect.objectContaining({ taskId: "pages", brief }),
      expect.objectContaining({ taskId: "nav" }),
    ]);
    expect(started()).toHaveLength(2);
  });

  it("returns an invalid plan as an Error to re-plan, then runs the valid one", async () => {
    const outcome = await swarm([
      { data: toolCall("delegateTasks", { tasks: [PLAN.tasks[0], { ...PLAN.tasks[1], ownedPaths: ["src/pages/nav.tsx"] }] }) },
      { data: toolCall("delegateTasks", PLAN) },
      { data: toolCall("checkBuild") },
      { data: text("Done.") },
    ], [DONE, NAV_DONE]);

    expect(outcome.finalType).toBe("function-resolved");
    const [invalid, valid] = toolResults(outcome.inferenceBodies);
    expect(invalid).toMatch(/^Error: Owned paths overlap between pages and nav/);
    expect(valid).toMatch(/^Started 2 helpers/);
    expect(mutationArgs("agentTasks:createTasks")).toHaveLength(1);
  });

  it.each([{ tasks: [] }, { tasks: [PLAN.tasks[0]] }])("returns an Error to the model for too few tasks (%j)", async ({ tasks }) => {
    const outcome = await swarm([
      { data: toolCall("delegateTasks", { tasks }) },
      { data: text("I need a valid delegation plan.") },
    ], []);

    expect(outcome.finalType).toBe("function-resolved");
    expect(toolResults(outcome.inferenceBodies)[0]).toBe(
      "Error: Delegate 2-4 tasks, or pass tasks [] with solo set to why this is too tiny to split",
    );
    expect(mutationArgs("agentTasks:createTasks")).toEqual([]);
    expect(started()).toEqual([]);
  });

  it("refuses a second delegateTasks call", async () => {
    const outcome = await swarm([
      { data: toolCall("delegateTasks", PLAN) },
      { data: toolCall("delegateTasks", PLAN) },
      { data: toolCall("checkBuild") },
      { data: text("Done.") },
    ], [DONE, NAV_DONE]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(toolResults(outcome.inferenceBodies)[1]).toBe("Error: already delegated, integrate now.");
    expect(started()).toHaveLength(2);
  });

  it.each(["worker", "sub-orchestrator"])("lets the integrator write a failed %s's files", async (role) => {
    const outcome = await swarm([
      { data: toolCall("delegateTasks", { tasks: [PLAN.tasks[0], { ...PLAN.tasks[1], role }] }) },
      { data: toolCall("writeFiles", { files: [{ path: "src/components/nav.tsx", content: "export const Nav = () => null;\n" }] }) },
      { data: toolCall("checkBuild") },
      { data: text("Done.") },
    ], [DONE, TIMED_OUT]);

    expect(outcome.finalType).toBe("function-resolved");
    const [, write] = toolResults(outcome.inferenceBodies);
    const report = news(outcome.inferenceBodies);
    expect(report).toContain("## pages: Pages (done)");
    expect(report).toContain("## nav: Navigation (failed)\nThe worker failed or timed out.\nFinish it yourself; it owned src/components/nav.tsx.");
    // Once all have reported, the integrator's writes are not guarded.
    expect(write).not.toMatch(/^Error/);
    expect(mutationArgs("system:createFiles")).toHaveLength(1);
  });

  it("goes on awaiting the helpers of a run that began before they reported by themselves", async () => {
    mocks.seedSwarmSnapshot.mockResolvedValue("snap");
    const outcome = await oldSwarm([
      { data: toolCall("delegateTasks", PLAN) },
      { data: toolCall("checkBuild") },
      { data: text("Done.") },
    ], [DONE, new Error("Timed out waiting for the invoked function")]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.invocations).toMatchObject([{ timeout: "9m" }, { timeout: "9m" }]);
    expect(started()).toEqual([]);
    expect(mutationArgs("helperReports:read")).toEqual([]);
    const [report] = toolResults(outcome.inferenceBodies);
    expect(report).toContain("## pages: Pages (done)");
    expect(report).toContain("## nav: Navigation (failed)\nTimed out waiting for the invoked function\n");
    expect(mocks.cleanupSwarmSandboxes).toHaveBeenCalledExactlyOnceWith({ messageId: "m1", snapshotId: "snap" });
    // It would keep writing after the integration build otherwise; its cancel skips onFailure.
    expect(inngest.send).toHaveBeenCalledWith([{ name: "agent-task/cancel", data: { agentTaskId: "task_1" } }]);
    expect(mutationArgs("agentTasks:finishTask")).toEqual([expect.objectContaining({ agentTaskId: "task_1", status: "error" })]);
  });

  it("cleans the swarm's sandboxes up once, when all have reported", async () => {
    mocks.query.mockImplementation(async (ref) => getFunctionName(ref) === "agentTasks:getSeedSnapshot" ? "snap" : QUERIES[getFunctionName(ref)]?.());
    const outcome = await swarm([
      { data: toolCall("delegateTasks", PLAN) },
      { data: toolCall("checkBuild") },
      { data: text("Done.") },
    ], [DONE, TIMED_OUT]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(mocks.cleanupSwarmSandboxes).toHaveBeenCalledExactlyOnceWith({ messageId: "m1", snapshotId: "snap" });
  });

  it("returns an Error, not a write, when no worker wrote anything", async () => {
    const outcome = await swarm([
      { data: toolCall("delegateTasks", PLAN) },
      { data: toolCall("checkBuild") },
      { data: text("Nothing was built.") },
    ], [{ status: "error", summary: "The task no longer exists.", writtenPaths: [] }, TIMED_OUT]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(toolResults(outcome.inferenceBodies)[0]).toMatch(/^Error: No worker wrote any files; build these tasks yourself/);
    const report = news(outcome.inferenceBodies);
    expect(report).not.toContain(INTEGRATE_NOTE);
    expect(report).toContain("## pages: Pages (failed)\nThe task no longer exists.");
    // Not a write: no build note, and a swarm that wrote nothing completes no first build (#338).
    expect(String(mutationArgs("system:updateMessageContent").at(-1)?.content)).toBe("Nothing was built.");
    expect(mutationArgs("projects:completeFirstBuild")).toEqual([]);
  });

  it("tells the agent to leave out a part the user stopped", async () => {
    const outcome = await swarm([
      { data: toolCall("delegateTasks", PLAN) }, { data: toolCall("checkBuild") }, { data: text("Built the pages.") },
    ], [DONE, { status: "stopped", summary: "You stopped this helper.", writtenPaths: ["src/components/nav.tsx"] }]);

    const report = news(outcome.inferenceBodies);
    const nav = report.slice(report.indexOf("## nav"), report.indexOf(INTEGRATE_NOTE));
    expect(nav).toContain("## nav: Navigation (stopped by the user)\nFiles written: src/components/nav.tsx\n");
    expect(nav).toContain("Do NOT build or finish that part yourself.");
    expect(nav).not.toMatch(/Finish (it|the rest) yourself/);
    expect(report).toContain("## pages: Pages (done)");
  });

  it("names the helpers the user stopped under a lead that finished", async () => {
    const outcome = await swarm([
      { data: toolCall("delegateTasks", PLAN) }, { data: toolCall("checkBuild") }, { data: text("Built it.") },
    ], [{ ...DONE, stoppedWorkers: ["Menu page"] }, NAV_DONE]);
    const report = news(outcome.inferenceBodies);
    expect(report).toContain("## pages: Pages (done)");
    expect(report).toContain("The user stopped its helpers for: Menu page. Do NOT build");
  });

  it.each([
    ["returned", { status: "unfinished", summary: "Unfinished: The reply has already ended.", writtenPaths: ["src/components/nav.css"] }, "src/components/nav.css, src/components/nav.tsx"],
    ["timed out", new Error("Timed out"), "src/components/nav.tsx"],
  ])("tells an old run to leave out a part the user stopped, whose worker %s", async (_, result, files) => {
    stoppedTasks = [
      { taskId: "nav", title: "Navigation", steps: [{ id: "w", kind: "tool", tool: "writeFiles", targets: ["src/components/nav.tsx"], status: "done", startedAt: 1 }] },
      { taskId: "pages/menu", title: "Menu page", steps: [] },
    ];
    const outcome = await oldSwarm([
      { data: toolCall("delegateTasks", PLAN) }, { data: toolCall("checkBuild") }, { data: text("Built the pages.") },
    ], [DONE, result]);
    const [report] = toolResults(outcome.inferenceBodies);
    expect(report).toContain(`## nav: Navigation (stopped by the user)\nFiles written: ${files}\n`);
    expect(report).toContain("The user stopped its helpers for: Menu page. Do NOT build");
  });

  it("refuses a plan under a user-locked folder before creating tasks, so the model can re-plan", async () => {
    projectFiles = [{ _id: "d1", name: "src", type: "folder", locked: true }];
    const outcome = await swarm([
      { data: toolCall("delegateTasks", PLAN) },
      { data: text("src is locked, so I left it alone.") },
    ], []);

    expect(outcome.finalType).toBe("function-resolved");
    expect(toolResults(outcome.inferenceBodies)[0]).toMatch(/^Error: src\/pages is locked by the user\..* Re-plan without it\.$/);
    expect(mutationArgs("system:createFolder")).toEqual([]);
    expect(mutationArgs("agentTasks:createTasks")).toEqual([]);
    expect(started()).toEqual([]);
  });

  it("runs as a normal build when the kill switch turned swarm off after the send", async () => {
    swarmEnabled = false;
    const outcome = await swarm([{ data: text("Hi.") }], []);

    const [first] = codingRequests(outcome.inferenceBodies);
    expect(first.tools?.map((tool) => tool.function.name)).not.toContain("delegateTasks");
    expect(String(first.messages[0].content)).not.toContain("## Swarm mode");
  });

  it("stops when cancelled during delegation, before any worker result", async () => {
    const outcome = await swarm(
      [{ data: toolCall("delegateTasks", PLAN) }, { data: text("Done.") }],
      [DONE, NAV_DONE],
      () => mutationArgs("agentTasks:createTasks").length > 0,
    );

    expect(outcome.finalType).toBe("cancelled");
    expect(started()).toEqual([]);
    expect(mutationArgs("system:updateMessageContent")).toEqual([]);
  });

  it("keeps a platform swarm at depth 1 unless SWARM_PLATFORM_MAX_DEPTH allows sub-orchestrators", async () => {
    const queries: Record<string, () => unknown> = { ...QUERIES, "swarm:getSwarmSettings": () => ({ enabled: true, platformMaxDepth: 1 }) };
    mocks.query.mockImplementation(async (ref) => queries[getFunctionName(ref)]?.());
    const plan = { tasks: [{ ...PLAN.tasks[0], role: "sub-orchestrator" }, PLAN.tasks[1]] };
    const outcome = await swarm([
      { data: toolCall("delegateTasks", plan) },
      { data: toolCall("delegateTasks", PLAN) },
      { data: toolCall("checkBuild") },
      { data: text("Done.") },
    ], [DONE, NAV_DONE]);

    expect(outcome.finalType).toBe("function-resolved");
    const [first] = codingRequests(outcome.inferenceBodies);
    expect(String(first.messages[0].content)).toContain("## Swarm mode");
    expect(String(first.messages[0].content)).not.toContain("sub-orchestrator");
    expect(toolResults(outcome.inferenceBodies)[0]).toMatch(/^Error: Sub-orchestrators are off for this run/);
    expect(mutationArgs("agentTasks:createTasks")).toEqual([expect.objectContaining({ byok: false })]);
  });

  it("builds alone when another platform swarm of the owner's is running", async () => {
    mocks.mutation.mockImplementation(async (ref, args) => {
      if (getFunctionName(ref) === "agentTasks:createTasks") {
        throw new ConvexError({ code: "CONFLICT", message: "Another swarm is already running for this account" });
      }
      return MUTATIONS[getFunctionName(ref)]?.(args) ?? null;
    });
    const outcome = await swarm([
      { data: toolCall("delegateTasks", PLAN) },
      { data: toolCall("checkBuild") },
      { data: text("Done.") },
    ], [DONE, NAV_DONE]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(toolResults(outcome.inferenceBodies)[0])
      .toBe("Error: another swarm is already running for this account; build this one yourself.");
    expect(started()).toEqual([]);
  });

  it.each([
    ["one-line copy change", "one-line copy change"],
    [`  ${"x".repeat(201)}  `, "x".repeat(200)],
  ])("keeps a tiny prompt solo with the classifier's reason, records its own (%s), and forces nothing", async (solo, expected) => {
    const outcome = await swarm([
      { data: toolCall("delegateTasks", { tasks: [], solo }) },
      { data: toolCall("writeFiles", { files: [{ path: "src/App.tsx", content: "export default () => null;\n" }] }) },
      { data: toolCall("checkBuild") },
      { data: text("Done.") },
    ], [], undefined, "Change the hero title to Hello");

    expect(outcome.finalType).toBe("function-resolved");
    expect(toolResults(outcome.inferenceBodies)[0]).toBe("Building solo: build it yourself, then run checkBuild.");
    expect(mutationArgs("agentTasks:createTasks")).toEqual([]);
    expect(started()).toEqual([]);
    // Merged as Convex stores them: the finish record keeps the call's recorded targets.
    const steps = mutationArgs("system:upsertMessageSteps")
      .reduce<AgentStep[]>((all, { steps }) => mergeMessageSteps(all, steps as AgentStep[]), []);
    expect(steps.find((step) => step.tool === "delegateTasks")?.targets).toEqual([expected]);
    // The board's reason is the classifier's, decided before the run.
    expect(swarmSoloReason(steps)).toBe("a small edit");
    expect(swarmHeader([], 0, 5000, swarmSoloReason(steps))).toBe("Swarm · Built solo: a small edit · 0:05");
    expect(forcedRequests(outcome.inferenceBodies)).toEqual([]);
  });

  it("keeps an edit that points at a file with @ solo: the note about it is not judged", async () => {
    const outcome = await swarm([{ data: text("Done.") }], [], undefined, "Change the title in @src/App.tsx to Hello");

    expect(JSON.stringify(outcome.inferenceBodies[0])).toContain("The user pointed at these project files");
    const steps = mutationArgs("system:upsertMessageSteps").flatMap(({ steps }) => steps as AgentStep[]);
    expect(swarmSoloReason(steps)).toBe("a small edit");
  });

  it("keeps a tiny follow-up to a completed reply solo", async () => {
    recentMessages = [
      { _id: "u0", role: "user", content: PIZZERIA },
      { _id: "a0", role: "assistant", content: "Built the site.", status: "completed" },
      { _id: "u1", role: "user", content: "change the button color to red" },
      { _id: "m1", role: "assistant", content: "", status: "processing" },
    ];
    const outcome = await swarm([
      { data: toolCall("writeFiles", { files: [{ path: "src/components/button.tsx", content: `export const B = () => <button>${"x".repeat(300)}</button>;\n` }] }) },
      { data: text("Done.") },
    ], [], undefined, "change the button color to red");

    expect(toolResults(outcome.inferenceBodies)[0]).not.toMatch(/^Error/);
    expect(forcedRequests(outcome.inferenceBodies)).toEqual([]);
    const steps = mutationArgs("system:upsertMessageSteps").flatMap(({ steps }) => steps as AgentStep[]);
    expect(swarmSoloReason(steps)).toBe("a small edit");
  });

  describe("a split request (the classifier says delegate)", () => {
    const FOUNDATION = toolCall("writeFiles", { files: [
      { path: "src/App.tsx", content: "import Home from './pages/home';\nexport default Home;\n" },
      // A one-line placeholder the pages worker overwrites, so App.tsx's import resolves meanwhile.
      { path: "src/pages/home.tsx", content: "export default () => null;\n" },
    ] });
    const PAGE = toolCall("writeFiles", { files: [{ path: "src/pages/menu.tsx", content: `export default () => <main>${"x".repeat(300)}</main>;\n` }] });
    const OVERLAP = { tasks: [PLAN.tasks[0], { ...PLAN.tasks[1], ownedPaths: ["src/pages/nav.tsx"] }] };

    it("caps the foundation at 2 steps, then routes delegation with a nudge", async () => {
      expect(FOUNDATION_MAX_STEPS).toBe(2);
      const outcome = await swarm([
        ...Array.from({ length: 2 }, () => ({ data: FOUNDATION })),
        { data: toolCall("delegateTasks", PLAN) },
        { data: toolCall("checkBuild") },
        { data: text("Done.") },
      ], [DONE, NAV_DONE]);

      expect(outcome.finalType).toBe("function-resolved");
      const requests = codingRequests(outcome.inferenceBodies);
      expect(requests).toHaveLength(5);
      expect(JSON.stringify(requests.slice(0, 2))).not.toContain(SWARM_DELEGATE_NUDGE);
      expect(forcedRequests(outcome.inferenceBodies)).toEqual([requests[2]]);
      expect(requests[2].messages.at(-1)).toEqual({ role: "user", content: SWARM_DELEGATE_NUDGE });
      expect(requests[2].tools?.map((tool) => tool.function.name)).toContain("delegateTasks");
      // OpenRouter Grok is nudged, not forced via tool_choice (see toolForcing).
      expect(requests[2]).toMatchObject({ model: "x-ai/grok-4.7", tool_choice: "auto" });
      expect(outcome.inferenceUrls[outcome.inferenceBodies.indexOf(requests[2])])
        .toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(started()).toHaveLength(2);
    });

    it("requests a minimal foundation and balanced page tasks", () => {
      expect(SWARM_ORCHESTRATOR_NOTE).toContain(`single writeFiles call of at most ${WRITE_BATCH_FILES} files`);
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("Do NOT write data, copy, or page content");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("at most 240 characters");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("no sitemap/robots/favicon extras");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("at most 2 pages");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("UI primitives/layout may be their own small task");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("no worker is a long pole");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("at most ~800 characters");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("never paste or restate them");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("also receives the user's original request");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("do not restate the request");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("on the very next call after the stubs batch");
    });

    it("tells the orchestrator which paths to own and which to write before delegating", () => {
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("ownedPaths must be files or folders under src/ or public/ (e.g. src/pages/Home.tsx, src/components/gallery, public), disjoint between tasks.");
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("Give static assets (public/: favicon, robots.txt, sitemap.xml, images) to a worker task that owns public/; root config and the shared files are yours: write them before delegating.");
    });

    it("keeps integration lean: only index.html and checkBuild once all have reported", () => {
      expect(SWARM_ORCHESTRATOR_NOTE).toContain("only edit index.html (title/meta) if needed and run checkBuild; do not rewrite or re-generate finished pages or assets.");
    });

    it("refuses a page write before delegation, then forces delegateTasks, which runs the workers", async () => {
      const outcome = await swarm([
        { data: FOUNDATION },
        { data: PAGE },
        { data: toolCall("delegateTasks", PLAN) },
        { data: toolCall("checkBuild") },
        { data: text("Done.") },
      ], [DONE, NAV_DONE]);

      expect(outcome.finalType).toBe("function-resolved");
      const [foundation, page] = toolResults(outcome.inferenceBodies);
      const report = news(outcome.inferenceBodies);
      expect(foundation).not.toMatch(/^Error/);
      expect(page).toBe("Error: Swarm mode: src/pages/menu.tsx belongs to a worker. Call delegateTasks now with 2-4 tasks that own it.");
      expect(report).toContain("## pages: Pages (done)");
      // Only the third call is the delegation turn: nudged, and on this route not forced.
      expect(forcedRequests(outcome.inferenceBodies)).toEqual([codingRequests(outcome.inferenceBodies)[2]]);
      expect((codingRequests(outcome.inferenceBodies)[2] as { tool_choice?: unknown }).tool_choice).toBe("auto");
      expect(mutationArgs("agentTasks:createTasks")[0].tasks).toHaveLength(2);
    });

    it("classifies Stop then \"continue\" on the stopped request, so it still delegates", async () => {
      recentMessages = [
        { _id: "u0", role: "user", content: PIZZERIA },
        { _id: "a0", role: "assistant", content: "", status: "cancelled" },
        { _id: "u1", role: "user", content: "continue" },
        { _id: "m1", role: "assistant", content: "", status: "processing" },
      ];
      const outcome = await swarm([
        { data: FOUNDATION },
        { data: PAGE },
        { data: toolCall("delegateTasks", PLAN) },
        { data: toolCall("checkBuild") },
        { data: text("Done.") },
      ], [DONE, NAV_DONE], undefined, "continue");

      expect(outcome.finalType).toBe("function-resolved");
      expect(toolResults(outcome.inferenceBodies)[1]).toMatch(/^Error: Swarm mode: src\/pages\/menu.tsx belongs to a worker/);
      expect(forcedRequests(outcome.inferenceBodies)).toHaveLength(1);
      expect(mutationArgs("agentTasks:createTasks")).toHaveLength(1);
    });

    it("builds solo with the reason, and completes, when the forced turn's request fails", async () => {
      const outcome = await swarm([
        { data: FOUNDATION },
        { data: PAGE },
        { error: { name: "Error", message: "400 tool_choice forced is not compatible with thinking" } },
        { data: PAGE },
        { data: toolCall("checkBuild") },
        { data: text("Done.") },
      ], []);

      expect(outcome.finalType).toBe("function-resolved");
      // The page write after the fallback goes through.
      expect(toolResults(outcome.inferenceBodies).at(-2)).not.toMatch(/^Error/);
      expect(mutationArgs("agentTasks:createTasks")).toEqual([]);
      const steps = mutationArgs("system:upsertMessageSteps")
        .reduce<AgentStep[]>((all, { steps }) => mergeMessageSteps(all, steps as AgentStep[]), []);
      expect(swarmSoloReason(steps)).toMatch(/^delegation failed \(.*tool_choice/);
    });

    it("gives a plain reason, not our internal code, when the relay gave up on the forced turn", async () => {
      const outcome = await swarm([
        { data: FOUNDATION },
        { data: PAGE },
        { data: { type: "error", error: { type: "relay_error", message: `${RELAY_FAILED}: 401` } } },
        { data: toolCall("checkBuild") },
        { data: text("Done.") },
      ], []);

      expect(outcome.finalType).toBe("function-resolved");
      const steps = mutationArgs("system:upsertMessageSteps")
        .reduce<AgentStep[]>((all, { steps }) => mergeMessageSteps(all, steps as AgentStep[]), []);
      expect(swarmSoloReason(steps)).toBe("delegation failed (the model's reply failed)");
      expect(JSON.stringify(mocks.mutation.mock.calls)).not.toContain(RELAY_FAILED);
    });

    it("stops instead of building solo when the forced turn is refused", async () => {
      const allowed = { plan: "pro", platformAllowed: true, reason: null, creditsLeft: 20, dayLeft: null };
      // Run start and the two foundation turns, then a hold.
      for (let i = 0; i < 4; i += 1) mocks.entitlement.mockReturnValueOnce(allowed);
      mocks.entitlement.mockReturnValue({ ...allowed, platformAllowed: false, reason: "on_hold" });
      const outcome = await swarm([{ data: FOUNDATION }, { data: PAGE }, { data: PAGE }], []);

      expect(outcome.data).toMatchObject({ success: false });
      expect(outcome.inferenceBodies).toHaveLength(2);
      expect(JSON.stringify(mutationArgs("system:upsertMessageSteps"))).not.toContain("delegation failed");
      expect(mutationArgs("system:updateMessageContent").at(-1)).toMatchObject({ content: refusedRunReply(PLATFORM_UNAVAILABLE_MESSAGE), outcome: "error" });
    });

    it("retries a missing admitted MCP tool on the delegation turn instead of building solo", async () => {
      mocks.query.mockImplementation(async (ref) =>
        getFunctionName(ref) === "system:getProjectMcpConnections"
          ? [{ connection: { authType: "none" }, link: {} }]
          : QUERIES[getFunctionName(ref)]?.());
      mocks.mcp.mockResolvedValue({
        tools: [createTool({ name: "mcp_existing", description: "mcp_existing", parameters: z.object({}), handler: mocks.executeMcp })],
        connectedSummaries: [], connectedServices: [], warnings: [], baselinesToRecord: [], reauthConnectionIds: [],
      });
      const pauseAfterCall = () => mutationArgs("system:upsertMessageSteps")
        .some(({ steps }) => steps.some((step: { id: string; status: string }) =>
          step.id === "call_mcp_existing" && (step.status === "error" || step.status === "done")));
      const first = await drive(
        { modelId: "x-ai/grok-4.7" },
        [{ data: FOUNDATION }, { data: PAGE }, { data: toolCall("mcp_existing") }],
        PIZZERIA,
        { mode: "swarm", ownerId: "user_1" },
        { invokeResults: [], cancelWhen: pauseAfterCall },
      );
      expect(first.finalType).toBe("cancelled");
      expect(mocks.executeMcp).toHaveBeenCalled();
      mocks.mcp.mockResolvedValue({
        tools: [], connectedSummaries: [], connectedServices: [], warnings: [], baselinesToRecord: [], reauthConnectionIds: [],
      });
      const replay = await drive(
        { modelId: "x-ai/grok-4.7" },
        [{ data: text("Done.") }],
        PIZZERIA,
        { mode: "swarm", ownerId: "user_1" },
        { invokeResults: [], initialStepState: first.stepState },
      );
      expect(replay).toMatchObject({ finalType: "function-rejected", retriable: true });
      expect(JSON.stringify(mutationArgs("system:upsertMessageSteps"))).not.toContain("delegation failed");
    });

    it("fails for a retry instead of building solo when the forced turn's access can't be read", async () => {
      const allowed = { plan: "pro", platformAllowed: true, reason: null, creditsLeft: 20, dayLeft: null };
      for (let i = 0; i < 4; i += 1) mocks.entitlement.mockReturnValueOnce(allowed);
      mocks.entitlement.mockImplementation(() => { throw new Error("Policy unavailable"); });
      const outcome = await swarm([{ data: FOUNDATION }, { data: PAGE }, { data: PAGE }], []);

      expect(outcome).toMatchObject({ finalType: "function-rejected", retriable: true });
      expect(outcome.inferenceBodies).toHaveLength(2);
      expect(JSON.stringify(mutationArgs("system:upsertMessageSteps"))).not.toContain("delegation failed");
      expect(mutationArgs("system:updateMessageContent")).toEqual([]);
    });

    it("refuses a placeholder over a file that already exists", async () => {
      projectFiles = [
        { _id: "d1", name: "src", type: "folder" },
        { _id: "d2", name: "pages", type: "folder", parentId: "d1" },
        { _id: "f1", name: "home.tsx", type: "file", parentId: "d2" },
      ];
      const outcome = await swarm([
        { data: FOUNDATION },
        { data: toolCall("delegateTasks", PLAN) },
        { data: toolCall("checkBuild") },
        { data: text("Done.") },
      ], [DONE, NAV_DONE]);

      expect(outcome.finalType).toBe("function-resolved");
      expect(toolResults(outcome.inferenceBodies)[0])
        .toBe("Error: Swarm mode: src/pages/home.tsx already exists, so it belongs to a worker; placeholders are for new files only. Call delegateTasks now with 2-4 tasks that own it.");
      expect(mutationArgs("system:createFiles")).toEqual([]);
    });

    it("lets an error after a successful delegation take the normal error path, not \"delegation failed\"", async () => {
      const outcome = await swarm([
        { data: FOUNDATION },
        { data: PAGE },
        { data: toolCall("delegateTasks", PLAN) },
        { error: { name: "Error", message: "500 upstream failed" } },
      ], [DONE, NAV_DONE]);

      expect(started()).toHaveLength(2);
      const steps = mutationArgs("system:upsertMessageSteps")
        .reduce<AgentStep[]>((all, { steps }) => mergeMessageSteps(all, steps as AgentStep[]), []);
      expect(steps.find((step) => step.id === "swarm-solo")).toBeUndefined();
    });

    it("redacts a secret in the failed delegation's reason", async () => {
      const outcome = await swarm([
        { data: FOUNDATION },
        { data: PAGE },
        { error: { name: "Error", message: "401 bad key sk-or-v1-abcdefghijklmnopqrstuvwxyz0123" } },
        { data: toolCall("checkBuild") },
        { data: text("Done.") },
      ], []);

      expect(outcome.finalType).toBe("function-resolved");
      const steps = mutationArgs("system:upsertMessageSteps")
        .reduce<AgentStep[]>((all, { steps }) => mergeMessageSteps(all, steps as AgentStep[]), []);
      expect(swarmSoloReason(steps)).toContain("[redacted-by-codenaya]");
      expect(JSON.stringify(steps)).not.toContain("abcdefghijklmnop");
    });

    it("forces delegateTasks when the orchestrator would end without delegating", async () => {
      const outcome = await swarm([
        { data: FOUNDATION },
        { data: text("All done.") },
        { data: toolCall("delegateTasks", PLAN) },
        { data: toolCall("checkBuild") },
        { data: text("Done.") },
      ], [DONE, NAV_DONE]);

      expect(outcome.finalType).toBe("function-resolved");
      expect(forcedRequests(outcome.inferenceBodies)).toHaveLength(1);
      expect(started()).toHaveLength(2);
    });

    it("refuses a solo call, and forces once more after an invalid forced plan", async () => {
      const outcome = await swarm([
        { data: toolCall("delegateTasks", { tasks: [], solo: "small enough" }) },
        { data: toolCall("delegateTasks", OVERLAP) },
        { data: toolCall("delegateTasks", PLAN) },
        { data: toolCall("checkBuild") },
        { data: text("Done.") },
      ], [DONE, NAV_DONE]);

      expect(outcome.finalType).toBe("function-resolved");
      const [solo, invalid, accepted] = toolResults(outcome.inferenceBodies);
      expect(solo).toMatch(/^Error: Swarm mode: this request is split among workers \(it names 4 pages or features/);
      expect(invalid).toMatch(/^Error: Owned paths overlap/);
      expect(accepted).toMatch(/^Started 2 helpers/);
      expect(forcedRequests(outcome.inferenceBodies)).toHaveLength(2);
    });

    it("builds solo, with the refusal as the board's reason, after two invalid forced plans", async () => {
      const outcome = await swarm([
        { data: FOUNDATION },
        { data: PAGE },
        { data: toolCall("delegateTasks", OVERLAP) },
        { data: toolCall("delegateTasks", OVERLAP) },
        { data: PAGE },
        { data: toolCall("checkBuild") },
        { data: text("Done.") },
      ], []);

      expect(outcome.finalType).toBe("function-resolved");
      const results = toolResults(outcome.inferenceBodies);
      // The page write after the fallback goes through.
      expect(results[4]).not.toMatch(/^Error/);
      expect(forcedRequests(outcome.inferenceBodies)).toHaveLength(2);
      expect(mutationArgs("agentTasks:createTasks")).toEqual([]);
      const steps = mutationArgs("system:upsertMessageSteps")
        .reduce<AgentStep[]>((all, { steps }) => mergeMessageSteps(all, steps as AgentStep[]), []);
      expect(swarmSoloReason(steps)).toMatch(/^Owned paths overlap between pages and nav/);
    });
  });

  it("offers no delegateTasks and no swarm note outside swarm mode", async () => {
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: text("Hi.") }], "Hi", { ownerId: "user_1" });

    const [first] = codingRequests(outcome.inferenceBodies);
    expect(first.tools?.map((tool) => tool.function.name)).not.toContain("delegateTasks");
    expect(String(first.messages[0].content)).not.toContain("## Swarm mode");
  });
});
