import { createHash } from "node:crypto";
/**
 * A swarm worker run alone under the driver: it writes only its owned paths,
 * meters usage against its task, keeps the parent's heartbeat fresh, and hands
 * off to the summary agent at its step or cost cap.
 */

import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  catalog: vi.fn(),
  account: vi.fn(),
  entitlement: vi.fn(),
  selfCheckWorker: vi.fn(),
  reply: vi.fn(),
}));

vi.mock("../swarm-sandbox", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../swarm-sandbox")>()),
  selfCheckWorker: mocks.selfCheckWorker,
}));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog, mocks.account), mutation: withEntitlement(mocks.mutation, mocks.account, mocks.entitlement, mocks.reply) } };
});

import { createAgent } from "@inngest/agent-kit";

import { inngest } from "@/inngest/client";
import { PLATFORM_UNAVAILABLE_MESSAGE } from "@/features/billing/credits";
import { selfCheckStep } from "../swarm-sandbox";
import { TURN_HEARTBEAT_ID } from "../agent-steps";
import { AI_NOT_CONFIGURED_MESSAGE, NO_ANSWER_MESSAGE } from "../failed-run-reply";
import { MAX_ORIGINAL_PROMPT_CHARS, WORKER_MAX_STEPS, capOriginalPrompt } from "../swarm";
import { FROM_ORCHESTRATOR_NOTE, SWARM_SUBORCH_NOTE, SWARM_WORKER_NOTE, WRITE_BATCH_FILES, WRITE_BATCH_LINES } from "./constants";
import { drive, text, toolCall } from "./process-message.driver";
import { buildProjectInstructionsSection, buildRepositoryInstructionsSection } from "@/features/projects/instructions";
import { swarmWorker } from "./swarm-worker";
import { createDelegateTasksTool } from "./tools/delegate-tasks";

const TASK = {
  taskId: "pages",
  title: "Pages",
  brief: "Build the home page.",
  ownedPaths: ["src/pages/"],
  modelId: "anthropic/claude-haiku-5.5",
  model: "Claude Haiku 5.5",
  messageId: "m1",
  projectId: "p1",
  status: "running",
};

const MUTATIONS: Record<string, (args: Record<string, unknown>) => unknown> = {
  "agentTasks:startTask": () => TASK,
  "system:createFolder": () => "folder_1",
  "system:createFiles": ({ files }) => (files as { name: string }[]).map(({ name }) => ({ name, fileId: `f_${name}` })),
};

const run = (inferences: Parameters<typeof drive>[1], extra: Record<string, unknown> = {}, invokeResults: unknown[] = [],
  retry: Pick<NonNullable<Parameters<typeof drive>[4]>, "initialStepState" | "attempt"> = {}) =>
  drive({ modelId: "x-ai/grok-4.7" }, inferences, "", {
    parentMessageId: "m1",
    agentTaskId: "t1",
    ownerId: "user_1",
    siblingOwnedPaths: ["src/components/nav.tsx"],
    planOverview: "## Plan\n- pages: home page\n- nav: navigation",
    ...extra,
  }, { fn: swarmWorker, invokeResults, ...retry });

const mutationArgs = (name: string) =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);

const taskSteps = () =>
  mutationArgs("agentTasks:upsertTaskSteps").flatMap(({ steps }) => steps as Array<{ id: string; status: string; error?: string }>);

/** The worker's system prompt as OpenRouter gets it for Claude: cacheable text blocks. */
type SystemBlock = { type: "text"; text: string; cache_control?: { type: string } };

const withUsage = (body: object) => ({ ...body, usage: { prompt_tokens: 1_000, completion_tokens: 1_000 } });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.reply.mockReturnValue({ status: "processing" });
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  mocks.query.mockImplementation(async (ref) =>
    getFunctionName(ref) === "system:getProjectById" ? { ownerId: "user_1" } :
      ["system:getProjectFiles", "files:getBuildFiles", "agentTasks:listStopped"].includes(getFunctionName(ref)) ? [] : null);
  mocks.mutation.mockImplementation(async (ref, args) => MUTATIONS[getFunctionName(ref)]?.(args) ?? null);
});

describe("swarmWorker", () => {
  it("reads what the main agent writes before its next turn, and keeps it in its place", async () => {
    MUTATIONS["helperMessages:readByHelper"] = ({ turn }) => turn === 1 ? ["Make it blue."] : [];
    try {
      const outcome = await run([{ data: toolCall("listFiles") }, { data: toolCall("listFiles") }, { data: text("Built the home page.") }]);
      const contents = (outcome.inferenceBodies as { messages: { role: string; content: unknown }[] }[]).map(({ messages }) => messages.slice(2).map(({ role, content }) => role === "user" ? String(content) : role));
      const note = `${FROM_ORCHESTRATOR_NOTE}\n\nMake it blue.`;
      expect(contents).toEqual([[], ["assistant", "tool", note], ["assistant", "tool", note, "assistant", "tool"]]);
    } finally {
      delete MUTATIONS["helperMessages:readByHelper"];
    }
  });

  it("asks the main agent without waiting, and without a key in the chat", async () => {
    MUTATIONS["helperMessages:toMain"] = () => "sent";
    const send = vi.spyOn(inngest, "send").mockResolvedValue({ ids: [] });
    const key = `sk-ant-api03-${"a".repeat(40)}`;
    try {
      const outcome = await run([{ data: toolCall("messageOrchestrator", { message: `Is ${key} the key?`, question: true }) }, { data: text("Built the home page.") }]);
      expect(outcome.data).toMatchObject({ status: "done" });
      const [sent] = mutationArgs("helperMessages:toMain");
      expect(sent).toMatchObject({ agentTaskId: "t1", asks: true });
      expect(sent.text).not.toContain(key);
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ name: "swarm/news", data: { messageId: "m1" } }));
    } finally {
      delete MUTATIONS["helperMessages:toMain"];
    }
  });

  it("offers a sub-orchestrator's worker no line to the main agent, which only its lead has", async () => {
    const tools = async (depth?: number) => ((await run([{ data: text("Built it.") }], { ...(depth ? { depth } : {}) })).inferenceBodies[0] as { tools: { function: { name: string } }[] }).tools.map((tool) => tool.function.name);
    expect(await tools()).toContain("messageOrchestrator");
    expect(await tools(2)).not.toContain("messageOrchestrator");
    expect(mutationArgs("helperMessages:readByHelper")).toHaveLength(1);
  });

  it("stops after two replies in a row with nothing in them, and says so", async () => {
    const empty = { choices: [{ message: { role: "assistant", content: null }, finish_reason: "length" }] };
    const outcome = await run([{ data: toolCall("listFiles") }, { data: empty }]);

    expect(outcome.inferenceBodies).toHaveLength(3);
    expect(outcome.data).toMatchObject({ status: "unfinished", summary: `Unfinished: ${NO_ANSWER_MESSAGE}` });
  });

  it.each(["worker", "sub-orchestrator"])("can't delete as a supervised %s, and passes that on", async (role) => {
    MUTATIONS["agentTasks:startTask"] = () => ({ ...TASK, role });
    MUTATIONS["agentTasks:createTasks"] = ({ tasks }) => (tasks as unknown[]).map((_, i) => `child_${i}`);
    const plan = { tasks: ["a", "b"].map((id) => ({ id, title: id, brief: `Build ${id}.`, ownedPaths: [`src/pages/${id}.tsx`] })) };
    const done = { status: "done", summary: "Built it.", writtenPaths: ["src/pages/a.tsx"] };
    const start = (extra: object) => run(role === "worker"
      ? [{ data: text("Built the home page.") }] : [{ data: toolCall("delegateTasks", plan) }, { data: text("Built it.") }], { ...extra }, [done, done]);
    const seen = (outcome: Awaited<ReturnType<typeof start>>) => {
      const body = outcome.inferenceBodies[0] as { messages: unknown[]; tools: Array<{ function: { name: string } }> };
      return {
        deletes: body.tools.some((tool) => tool.function.name === "deleteFiles"),
        told: JSON.stringify(body.messages).includes("You can't delete files in this run"),
        children: (outcome.invocations as Array<{ payload: { data: { supervised?: true } } }>).map(({ payload }) => payload.data.supervised),
        repair: mocks.selfCheckWorker.mock.calls.at(-1)?.[0].supervised,
      };
    };
    const children = (value?: true) => role === "worker" ? [] : [value, value];
    try {
      expect(seen(await start({}))).toEqual({ deletes: true, told: false, children: children(), repair: undefined });
      expect(seen(await start({ supervised: true }))).toEqual({ deletes: false, told: true, children: children(true), repair: true });
    } finally {
      MUTATIONS["agentTasks:startTask"] = () => TASK;
    }
  });

  describe("the limit of the whole run", () => {
    const spent = (credits: () => number) => {
      const other = mocks.query.getMockImplementation()!;
      mocks.query.mockImplementation(async (ref) => getFunctionName(ref) === "credits:runCreditsForServer" ? credits() : other(ref));
    };

    it("makes no model call once the others have used it up", async () => {
      spent(() => 50);
      const outcome = await run([], { runCreditLimit: 50 });
      expect(outcome.inferenceBodies).toEqual([]);
      expect(outcome.data).toMatchObject({ status: "unfinished", summary: expect.stringContaining("limit for one run (credits: 50)") });
      expect(mutationArgs("agentTasks:finishTask")).toHaveLength(1);
    });

    it("sums up when the run reaches it", async () => {
      spent(() => mutationArgs("credits:recordRunUsage").length ? 50 : 10);
      const outcome = await run([{ data: toolCall("listFiles") }, { data: text("Half of it.") }], { runCreditLimit: 50 });
      expect(outcome.inferenceBodies).toHaveLength(2);
      expect(JSON.stringify(outcome.inferenceBodies.at(-1))).toContain("limit for one run (credits: 50)");
      expect(outcome.data).toMatchObject({ status: "unfinished", summary: expect.stringContaining("Half of it.") });
    });

    it("is passed on to a sub-orchestrator's own workers", async () => {
      MUTATIONS["agentTasks:startTask"] = () => ({ ...TASK, role: "sub-orchestrator" });
      MUTATIONS["agentTasks:createTasks"] = ({ tasks }) => (tasks as unknown[]).map((_, i) => `child_${i}`);
      spent(() => 1);
      const plan = { tasks: ["a", "b"].map((id) => ({ id, title: id, brief: `Build ${id}.`, ownedPaths: [`src/pages/${id}.tsx`] })) };
      const done = { status: "done", summary: "Built it.", writtenPaths: ["src/pages/a.tsx"] };
      try {
        const outcome = await run([{ data: toolCall("delegateTasks", plan) }, { data: text("Built it.") }], { runCreditLimit: 50 }, [done, done]);
        expect((outcome.invocations as Array<{ payload: { data: object } }>).map(({ payload }) => payload.data))
          .toEqual([expect.objectContaining({ runCreditLimit: 50 }), expect.objectContaining({ runCreditLimit: 50 })]);
      } finally {
        MUTATIONS["agentTasks:startTask"] = () => TASK;
      }
    });
  });

  it("thinks as hard as its run does", async () => {
    const outcome = await run([{ data: text("Built it.") }], { model: { modelId: "x-ai/grok-4.7", effort: "quick" } });
    expect(outcome.inferenceBodies[0]).toMatchObject({ reasoning: { effort: "low" } });
  });

  it("answers a call to a tool it doesn't have with an error, and finishes", async () => {
    const outcome = await run([{ data: toolCall("checkBuild") }, { data: text("Built the home page.") }]);

    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { status: "done" } });
    expect(taskSteps()).toContainEqual(expect.objectContaining({
      id: "call_checkBuild", status: "error", error: expect.stringContaining("There is no tool named"),
    }));
  });

  it("refuses a tool call whose arguments parse to a scalar, and finishes", async () => {
    const outcome = await run([{
      data: {
        choices: [{
          message: {
            role: "assistant",
            content: null,
            tool_calls: [{ id: "call_listFiles", type: "function", function: { name: "listFiles", arguments: "5" } }],
          },
          finish_reason: "tool_calls",
        }],
      },
    }, { data: text("Built the home page.") }]);

    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { status: "done" } });
    expect(taskSteps()).toContainEqual(expect.objectContaining({
      id: "call_listFiles", status: "error", error: expect.stringContaining("arguments must be an object"),
    }));
  });

  it("lets a known tool's validation answer null arguments, and finishes", async () => {
    const outcome = await run([{
      data: {
        choices: [{
          message: {
            role: "assistant",
            content: null,
            tool_calls: [{ id: "call_readFiles", type: "function", function: { name: "readFiles", arguments: "null" } }],
          },
          finish_reason: "tool_calls",
        }],
      },
    }, { data: text("Built the home page.") }]);

    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { status: "done" } });
    expect(taskSteps()).toContainEqual(expect.objectContaining({ id: "call_readFiles", status: "error" }));
  });

  it("makes no more calls once its parent's reply has ended", async () => {
    mocks.mutation.mockImplementation(async (ref, args) => {
      if (getFunctionName(ref) === "credits:recordRunUsage") mocks.reply.mockReturnValue({ status: "cancelled" });
      return MUTATIONS[getFunctionName(ref)]?.(args) ?? null;
    });
    const outcome = await run([{ data: withUsage(toolCall("listFiles")) }, { data: text("Built the home page.") }]);

    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { status: "unfinished" } });
    expect(outcome.inferenceBodies).toHaveLength(1);
    expect(mocks.selfCheckWorker).not.toHaveBeenCalled();
    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({ inputTokens: 1_000, outputTokens: 1_000 });
  });

  it("writes its owned file, refuses an outside write, and reports what it wrote", async () => {
    const outcome = await run([
      { data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content: "export default () => null;\n" }] }) },
      { data: toolCall("editFile", { path: "src/App.tsx", edits: [{ oldText: "a", newText: "b" }] }) },
      { data: withUsage(text("Built the home page.\nNEEDS: route /home in src/App.tsx")) },
    ]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.data).toEqual({
      status: "done",
      summary: "Built the home page.\nNEEDS: route /home in src/App.tsx",
      writtenPaths: ["src/pages/home.tsx"],
    });
    const steps = taskSteps();
    expect(steps).toContainEqual(expect.objectContaining({ id: "call_writeFiles", status: "done" }));
    expect(steps).toContainEqual(expect.objectContaining({
      id: "call_editFile", status: "error", error: expect.stringMatching(/Write refused/),
    }));
    expect(mutationArgs("system:updateFile")).toHaveLength(0);

    const [request] = outcome.inferenceBodies as Array<{
      messages: Array<{ content: unknown }>;
      tools: Array<{ function: { name: string } }>;
    }>;
    // Path-based tools only: no rename, move, id-based writes, build, env or MCP.
    expect(request.tools.map((tool) => tool.function.name).sort()).toEqual(
      ["askUser", "deleteFiles", "editFile", "listFiles", "messageOrchestrator", "readFiles", "searchFiles", "writeFiles"],
    );
    // The shared system block is cached; the task line follows it uncached.
    const [shared, taskLine, ...more] = request.messages[0].content as SystemBlock[];
    expect(more).toHaveLength(0);
    expect(shared).toMatchObject({ cache_control: { type: "ephemeral" } });
    expect(shared.text).toContain("[swarm-worker]");
    expect(shared.text).not.toContain("scaffoldViteApp");
    expect(shared.text).toContain(`as few writeFiles calls as you can, each at most ${WRITE_BATCH_FILES} files and about ${WRITE_BATCH_LINES} lines in all`);
    expect(shared.text).toContain("is cut off and writes NOTHING. editFile stays right for changes to existing files.");
    expect(shared.text).toContain("Read only files you must import from; shared types and stubs are listed in the tree.");
    expect(shared.text).toContain("Avoid per-file edit/read loops. Do not re-read what you wrote.");
    expect(shared.text).toContain("Do not run checkBuild or any build: the orchestrator integrates and checks the complete project.");
    expect(shared.text).toContain("Stop once your files are written. Finish with a one-line summary");
    expect(shared.text).not.toContain("Owned paths:");
    expect(taskLine).not.toHaveProperty("cache_control");
    expect(taskLine.text).toMatch(/^## Your task: .*\nOwned paths: src\/pages\/$/);
    expect(request.messages.at(-1)?.content).toBe(TASK.brief);

    expect(mutationArgs("agentTasks:startTask")[0]).toMatchObject({ agentTaskId: "t1", parentMessageId: "m1", projectId: "p1" });
    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({
      messageId: "m1", agentTaskId: "t1", source: "platform", inputTokens: 1_000, outputTokens: 1_000,
      modelId: "anthropic/claude-haiku-5.5", model: "Codenaya · anthropic/claude-haiku-5.5",
    });
    // Three turns in well under WORKER_HEARTBEAT_MS: one parent write.
    expect(mutationArgs("system:upsertMessageSteps")).toEqual([expect.objectContaining({
      messageId: "m1", steps: [expect.objectContaining({ id: TURN_HEARTBEAT_ID })],
    })]);
    expect(mutationArgs("agentTasks:finishTask")).toEqual([expect.objectContaining({ agentTaskId: "t1", status: "done", writtenPaths: ["src/pages/home.tsx"] })]);
  });

  it("wakes the main agent once its report is stored, but a lead awaits its own workers", async () => {
    const send = vi.spyOn(inngest, "send").mockResolvedValue({ ids: [] });
    await run([{ data: text("Built it.") }]);
    expect(send.mock.calls).toEqual([[{ name: "swarm/news", data: { messageId: "m1" } }]]);
    const finished = mocks.mutation.mock.calls.findIndex(([ref]) => getFunctionName(ref) === "agentTasks:finishTask");
    expect(send.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.mutation.mock.invocationCallOrder[finished]);

    send.mockClear();
    await run([{ data: text("Built it.") }], { depth: 2 });
    expect(send).not.toHaveBeenCalled();
  });

  it("reports even when the main agent can't be woken: it looks by itself", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(inngest, "send").mockRejectedValue(new Error("Inngest is down"));
    const outcome = await run([{ data: text("Built it.") }]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(mutationArgs("agentTasks:finishTask")).toHaveLength(1);
  });

  it("tells the main agent when it failed for good", async () => {
    const send = vi.spyOn(inngest, "send").mockResolvedValue({ ids: [] });
    const { onFailure } = (swarmWorker as unknown as { opts: { onFailure: (ctx: unknown) => Promise<void> } }).opts;
    await onFailure({ event: { data: { event: { data: { parentMessageId: "m1", agentTaskId: "t1" } } } }, step: { run: (_id: string, fn: () => unknown) => fn() } });
    expect(mutationArgs("agentTasks:finishTask")).toEqual([expect.objectContaining({ agentTaskId: "t1", status: "error" })]);
    expect(send).toHaveBeenCalledExactlyOnceWith({ name: "swarm/news", data: { messageId: "m1" } });
  });

  describe("asking the user", () => {
    const ASK = { question: "Sell to shops or to guests?", options: ["Guests", "Shops"] };
    /** `ended` is how the question ends once the worker has slept twice. */
    const askRun = (ended: { status: string; answer?: { optionId: string } }, onSleep = () => {}) => {
      let sleeps = 0;
      const query = mocks.query.getMockImplementation()!;
      mocks.query.mockImplementation(async (ref, args) => getFunctionName(ref) === "runQuestions:get"
        ? { status: sleeps < 2 ? "pending" : ended.status, expiresAt: Date.now() + 60_000 } : query(ref, args));
      mocks.mutation.mockImplementation(async (ref, args) => getFunctionName(ref) === "runQuestions:expire"
        ? (ended.answer ? { answer: ended.answer } : {}) : MUTATIONS[getFunctionName(ref)]?.(args) ?? null);
      return drive({ modelId: "x-ai/grok-4.7" }, [
        { data: withUsage(toolCall("askUser", { ...ASK, options: JSON.stringify(ASK.options) })) },
        { data: text("Built the shop page.") },
      ], "", { parentMessageId: "m1", agentTaskId: "t1", ownerId: "user_1", planOverview: "## Plan" },
      { fn: swarmWorker, onSleep: () => { sleeps += 1; onSleep(); } });
    };

    it("waits outside any model call, gives the model the answer and reports it", async () => {
      const outcome = await askRun({ status: "answered", answer: { optionId: "2" } });

      expect(outcome.finalType).toBe("function-resolved");
      expect(mutationArgs("runQuestions:create")).toEqual([expect.objectContaining({
        messageId: "m1", agentTaskId: "t1", question: ASK.question, detail: expect.stringContaining("Pages"), allowText: true,
        options: [{ id: "1", label: "Guests" }, { id: "2", label: "Shops" }],
      })]);
      expect(outcome.inferenceBodies).toHaveLength(2);
      expect(JSON.stringify(outcome.inferenceBodies[1])).toContain("The user answered:");
      expect(outcome.data).toMatchObject({
        status: "done", summary: 'Built the shop page.\n\nThe user answered "Sell to shops or to guests?" with: "Shops".',
      });
      // The call that asked is recorded and closed before the wait, and the next starts after it: a wait costs nothing.
      const at = (name: string) =>
        mocks.mutation.mock.invocationCallOrder[mocks.mutation.mock.calls.findIndex(([ref]) => getFunctionName(ref) === name)];
      const [first, second] = mocks.reply.mock.invocationCallOrder; // credits.startModelCall
      expect(mutationArgs("credits:recordRunUsage")[0]).toMatchObject({ endsCall: true });
      const order = [first, at("credits:recordRunUsage"), at("runQuestions:create"), at("runQuestions:expire"), second];
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(mocks.reply).toHaveBeenCalledTimes(2);
      expect(taskSteps()).toContainEqual(expect.objectContaining({ id: "call_askUser", status: "done" }));
    });

    it("without an answer it goes on, and its report names the assumption", async () => {
      const outcome = await askRun({ status: "expired" });
      expect(outcome.data).toMatchObject({ status: "done", summary: expect.stringContaining('Assumption: "Guests" for the question') });
    });

    it("Stop during the wait: it ends without an error or another model call", async () => {
      // As `endRun` leaves it: the reply is over and the question gone, but this worker isn't cancelled yet.
      const outcome = await askRun({ status: "expired" }, () => mocks.reply.mockReturnValue({ status: "cancelled" }));
      expect(outcome).toMatchObject({ finalType: "function-resolved", data: { status: "unfinished" } });
      expect(outcome.inferenceBodies).toHaveLength(1);
    });
  });

  const staticSnapshot = (content: string, shared = "export const site = {};", contract = "", manifest = "") => {
    mocks.query.mockImplementation(async (ref) => getFunctionName(ref) === "files:getBuildFiles" ? [
      { _id: "manifest", name: "package.json", type: "file", content: manifest },
      { _id: "layout", name: "src/app/layout.tsx", type: "file", content: "export default () => null;" },
      { _id: "src", name: "src", type: "folder" },
      { _id: "pages", name: "pages", type: "folder", parentId: "src" },
      { _id: "home", name: "home.tsx", type: "file", parentId: "pages", content },
      { _id: "data", name: "data.ts", type: "file", parentId: "pages", content: shared },
      { _id: "types", name: "types.ts", type: "file", parentId: "src", content: contract },
      // An unrelated broken file must not send this worker back to repair it.
      { _id: "other", name: "other.ts", type: "file", parentId: "src", content: 'import "./missing";' },
    ] : getFunctionName(ref) === "system:getProjectById" ? { ownerId: "user_1" } :
      getFunctionName(ref) === "system:getProjectFiles" ? [] : null);
  };

  it.each([true, false])("prompts once for a missing import and finishes even if still broken (repaired: %s)", async (repaired) => {
    const broken = 'import Missing from "@/components/Missing"; export default Missing;';
    staticSnapshot(broken);
    const outcome = await run([
      { data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content: broken }] }) },
      { data: text("Built it.") },
      ...(repaired ? [{ data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content: "export default () => null;" }] }) }] : []),
      { data: text(repaired ? "Fixed the import." : "NEEDS: missing shared component.") },
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.data).toMatchObject({ status: "done", summary: repaired ? "Fixed the import." : "NEEDS: missing shared component." });
    expect(outcome.inferenceBodies).toHaveLength(repaired ? 4 : 3);
    const requests = outcome.inferenceBodies as Array<{ messages: Array<{ role: string; content: unknown }> }>;
    const fix = requests[2].messages.at(-1);
    expect(fix).toEqual({ role: "user", content: expect.stringContaining("Fix these before finishing") });
    expect(fix?.content).toContain("@/components/Missing (imported by src/pages/home.tsx)");
    expect(fix?.content).not.toContain("other.ts");
    expect(fix?.content).toContain("Read the shared contract files you use");
    expect(fix?.content).toContain("Give the FULL final summary again, including any NEEDS: lines");
    expect(requests.filter((request) => String(request.messages.at(-1)?.content).startsWith("Fix these before finishing"))).toHaveLength(1);
  });

  it.each([false, true])("preserves the first NEEDS block unless the repair summary supplies one (repeated: %s)", async (repeated) => {
    const content = 'import Missing from "./missing"; export default Missing;';
    const needs = "NEEDS: add react-router-dom\n- Wire /home in src/App.tsx";
    staticSnapshot(content);
    const outcome = await run([
      { data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content }] }) },
      { data: text(`Built it.\n${needs}`) },
      { data: text(`Fixed it.${repeated ? `\n${needs}` : ""}`) },
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.data).toMatchObject({ summary: `Fixed it.\n${needs}` });
    expect(mutationArgs("agentTasks:finishTask").at(-1)).toMatchObject({ summary: `Fixed it.\n${needs}` });
    expect(outcome.inferenceBodies).toHaveLength(3);
  });

  it.each(["next", "vite"])("uses projectChecks' framework detection for %s", async (framework) => {
    const content = 'import Missing from "./missing"; import { MissingExport } from "./data"; export default Missing;';
    staticSnapshot(content, "export const present = {};", "", JSON.stringify({ dependencies: { [framework]: "1.0.0" } }));
    const outcome = await run([
      { data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content }] }) },
      { data: text("Built it.") },
      ...(framework === "vite" ? [{ data: text("NEEDS: missing import.") }] : []),
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(framework === "next" ? 2 : 3);
  });

  it("finishes clean imports without another turn", async () => {
    const content = 'import { site as data } from "./data"; export default () => data;';
    staticSnapshot(content);
    const outcome = await run([
      { data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content }] }) },
      { data: text("Built it.") },
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(2);
  });

  it.each([
    ['import { missing as data } from "./data";', "no such export"],
    ['import data from "./data";', "no default export"],
  ])("checks shared exports: %s", async (imports, diagnostic) => {
    const content = `${imports} export default () => data;`;
    staticSnapshot(content);
    const outcome = await run([
      { data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content }] }) },
      { data: text("Built it.") },
      { data: text("NEEDS: shared data export.") },
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(3);
    const requests = outcome.inferenceBodies as Array<{ messages: Array<{ content: unknown }> }>;
    expect(requests[2].messages.at(-1)?.content).toContain(diagnostic);
  });

  it.each([
    { target: "@/components/nav", retry: false },
    { target: "./missing", retry: true },
    { target: "../../public/missing.png", retry: true },
    { target: "@/unowned/missing", retry: true },
    { target: "@/types/missing", retry: false },
    { target: "@/data/missing", retry: false },
    { target: "@/components/shared/missing", retry: false },
    { target: "@/App", retry: false },
  ])("defers sibling/foundation imports but checks own/unowned: $target", async ({ target, retry }) => {
    const content = `import Missing from "${target}"; export default Missing;`;
    staticSnapshot(content);
    const outcome = await run([
      { data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content }] }) },
      { data: text("Built it.") },
      ...(retry ? [{ data: text("NEEDS: missing import.") }] : []),
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(retry ? 3 : 2);
  });

  it.each(["", "// fully written sibling\n".repeat(20)])("defers sibling exports even when already on disk (%s)", async (stub) => {
    const content = 'import { Missing } from "./data"; export default Missing;';
    staticSnapshot(content, stub);
    mocks.mutation.mockImplementation(async (ref, args) => getFunctionName(ref) === "agentTasks:startTask"
      ? { ...TASK, ownedPaths: ["src/pages/home.tsx"] } : MUTATIONS[getFunctionName(ref)]?.(args) ?? null);
    const outcome = await run([
      { data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content }] }) },
      { data: text("Built it.") },
    ], { siblingOwnedPaths: ["src/pages/data.ts"] });
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(2);
  });

  it.each([false, true])("checks shared exports only past the placeholder threshold (complete: %s)", async (complete) => {
    const content = 'import { Missing } from "../types"; export default Missing;';
    staticSnapshot(content, "", "export const present = {};" + (complete ? "// implemented\n".repeat(20) : ""));
    const outcome = await run([
      { data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content }] }) },
      { data: text("Built it.") },
      ...(complete ? [{ data: text("NEEDS: shared type export.") }] : []),
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(complete ? 3 : 2);
  });

  it.each([undefined, 2])("defers outside missing imports without a complete top-level plan (depth: %s)", async (depth) => {
    const content = 'import Missing from "@/unknown/Missing"; export default Missing;';
    staticSnapshot(content);
    const outcome = await run([
      { data: toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content }] }) },
      { data: text("Built it.") },
    ], depth === undefined ? { siblingOwnedPaths: undefined } : { depth });
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(2);
  });

  it("skips the static snapshot when nothing was written", async () => {
    const outcome = await run([{ data: text("No changes needed.") }]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(1);
    expect(mocks.query.mock.calls.some(([ref]) => getFunctionName(ref) === "files:getBuildFiles")).toBe(false);
  });

  it("puts the user's original request in the system prompt, and none when absent", async () => {
    const withPrompt = await run([{ data: text("Built it.") }], { originalPrompt: "Pizzeria on 5 Main St, margherita 9.50" });
    const [request] = withPrompt.inferenceBodies as Array<{ messages: Array<{ content: unknown }> }>;
    expect((request.messages[0].content as SystemBlock[])[0].text).toContain("original request (context, build only your task)\nPizzeria on 5 Main St, margherita 9.50");

    const without = await run([{ data: text("Built it.") }]);
    const [bare] = without.inferenceBodies as Array<{ messages: Array<{ content: unknown }> }>;
    expect((bare.messages[0].content as SystemBlock[])[0].text).not.toContain("original request");
  });

  it.each([["worker", SWARM_WORKER_NOTE], ["sub-orchestrator", SWARM_SUBORCH_NOTE]])("gives a %s the design direction", async (role, note) => {
    MUTATIONS["agentTasks:startTask"] = () => ({ ...TASK, role });
    try {
      const outcome = await run([{ data: text("Built it.") }], { design: "Ledger: petrol on white. Ban: no purple." });
      const [request] = outcome.inferenceBodies as Array<{ messages: Array<{ content: unknown }> }>;
      const system = (request.messages[0].content as SystemBlock[])[0].text;
      expect(system).toContain(note);
      expect(system).toContain("## Design direction (binding)\nLedger: petrol on white. Ban: no purple.");
    } finally {
      MUTATIONS["agentTasks:startTask"] = () => TASK;
    }
  });

  it("puts the project's instructions in the shared cached prompt, below its own rules, and none when absent", async () => {
    const projectGuidance = buildProjectInstructionsSection("Prices in INR.") + buildRepositoryInstructionsSection("AGENTS.md", "Use tabs.");
    const outcome = await run([{ data: text("Built it.") }], { projectGuidance });
    const [request] = outcome.inferenceBodies as Array<{ messages: Array<{ content: unknown }> }>;
    const [shared, taskLine] = request.messages[0].content as SystemBlock[];
    expect(shared).toMatchObject({ cache_control: { type: "ephemeral" } });
    // The sections name <critical_rules>, so the worker's prompt must have it.
    const order = ["\n</critical_rules>", "[swarm-worker]", "\nPrices in INR.\n", "\n> Use tabs.\n", "## Project files"]
      .map((marker) => shared.text.indexOf(marker));
    expect(order[0]).toBeGreaterThan(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(taskLine.text).toMatch(/^## Your task: /);

    const without = await run([{ data: text("Built it.") }]);
    const [bare] = without.inferenceBodies as Array<{ messages: Array<{ content: unknown }> }>;
    expect((bare.messages[0].content as SystemBlock[])[0].text).not.toMatch(/<(project|repository)_instructions>/);
  });

  it("stores its report without a suggestions block (#256)", async () => {
    const outcome = await run([
      { data: text("Built the home page.\n\n<suggestions>\nAdd a footer\n</suggestions>") },
    ]);

    expect(outcome.data).toMatchObject({ status: "done", summary: "Built the home page." });
    expect(mutationArgs("agentTasks:finishTask")).toEqual([
      expect.objectContaining({ status: "done", summary: "Built the home page." }),
    ]);
    const [request] = outcome.inferenceBodies as Array<{ messages: Array<{ content: unknown }> }>;
    // Its reply goes to the orchestrator: the NEEDS: report, not the user voice or chips.
    const [shared] = request.messages[0].content as SystemBlock[];
    expect(shared.text).toContain("in a NEEDS: section for the orchestrator");
    expect(shared.text).toContain(
      "Your reply goes to the orchestrator, not the user: no next steps, suggestions or action chips.",
    );
  });

  it("checks JSON-string array args against its owned paths like real ones", async () => {
    const outcome = await run([
      { data: toolCall("writeFiles", { files: JSON.stringify([{ path: "src/pages/home.tsx", content: "export default () => null;\n" }]) }) },
      { data: toolCall("deleteFiles", { paths: JSON.stringify(["src/App.tsx"]) }) },
      { data: withUsage(text("Built the home page.")) },
    ]);

    expect(outcome.data).toMatchObject({ status: "done", writtenPaths: ["src/pages/home.tsx"] });
    const steps = taskSteps();
    expect(steps).toContainEqual(expect.objectContaining({ id: "call_writeFiles", status: "done" }));
    expect(steps).toContainEqual(expect.objectContaining({
      id: "call_deleteFiles", status: "error", error: expect.stringMatching(/Write refused/),
    }));
    expect(mutationArgs("system:deleteFile")).toHaveLength(0);
  });

  it("hands its last step to the summary agent at the step cap", async () => {
    const outcome = await run([
      ...Array.from({ length: WORKER_MAX_STEPS - 1 }, () => ({ data: toolCall("listFiles") })),
      { data: text("Listed files; the page is unfinished.") },
    ]);

    expect(outcome.inferenceBodies).toHaveLength(WORKER_MAX_STEPS);
    const summary = "Unfinished (step or cost cap): Listed files; the page is unfinished.";
    expect(outcome.data).toMatchObject({ status: "unfinished", summary });
    expect(mutationArgs("agentTasks:finishTask")).toEqual([expect.objectContaining({ status: "done", summary })]);
  }, 20_000); // 20 replayed turns: ~2 s alone, past the 5 s default under the full suite

  it("hands off to the summary agent once its usage crosses the cost cap", async () => {
    mocks.catalog.mockReturnValue({
      models: [{
        id: "anthropic/claude-haiku-5.5", name: "Haiku", vendor: "a", provider: "openrouter",
        providerModelId: "anthropic/claude-haiku-5.5", vision: false, tools: "reported",
        pricing: { mode: "blended", usdPerMTok: 300 }, access: "everyone", hidden: true,
      }, {
        id: "x-ai/grok-4.7", name: "Grok", vendor: "x", provider: "openrouter",
        providerModelId: "x-ai/grok-4.7", vision: false, tools: "reported",
        pricing: { mode: "blended", usdPerMTok: 10 }, access: "everyone", hidden: false,
      }],
      defaultModelId: "x-ai/grok-4.7",
      utilityModelId: "x-ai/grok-4.7",
    });
    const outcome = await run([
      { data: withUsage(toolCall("listFiles")) }, // 2,000 tokens at $300/MTok: $0.60
      { data: text("Stopped at the budget.") },
    ]);

    expect(outcome.inferenceBodies).toHaveLength(2);
    expect(outcome.data).toMatchObject({ status: "unfinished" });
    expect(mutationArgs("credits:recordRunUsage")[0].costUsd).toBeCloseTo(0.6, 10);
  });

  /** An enforced balance of `left` credits, on a model at $10/MTok. */
  const creditsLeft = (left: number) => {
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    const now = Date.now();
    mocks.account.mockReturnValue({ plan: "free", periodStartsAt: Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1),
      periodUsed: 0, dayStartsAt: new Date(now).setUTCHours(0, 0, 0, 0), dayUsed: 60 - left });
    mocks.query.mockImplementation(async (ref) => getFunctionName(ref) === "system:getProjectById"
      ? { ownerId: "real_owner" } : []);
    mocks.catalog.mockReturnValue({
      models: [{
        id: "anthropic/claude-haiku-5.5", name: "Haiku", vendor: "a", provider: "openrouter",
        providerModelId: "anthropic/claude-haiku-5.5", vision: false, tools: "reported",
        pricing: { mode: "blended", usdPerMTok: 10 }, access: "everyone", hidden: false,
      }],
      defaultModelId: "anthropic/claude-haiku-5.5", utilityModelId: "anthropic/claude-haiku-5.5",
    });
  };

  it.each([
    { left: 0, final: false }, { left: 3, final: false }, { left: 4, final: false }, { left: 2, final: true },
  ])("stops at a $left-credit balance and preserves a final answer: $final", async ({ left, final }) => {
    creditsLeft(left);
    const outcome = await run([
      ...(left > 0 ? [{ data: withUsage(final ? text("The real final answer.") : toolCall("listFiles")) }] : []), // 3 credits
      ...(left > 3 ? [{ data: withUsage(toolCall("listFiles")) }] : []),
      ...(!final ? [{ data: text("Listed files; the task is unfinished.") }] : []),
    ]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(final || left === 0 ? 1 : left === 3 ? 2 : 3);
    expect(outcome.data).toMatchObject({ status: final ? "done" : "unfinished", summary: expect.stringContaining("ran out of credits") });
    if (final) expect(outcome.data).toMatchObject({ summary: expect.stringContaining("The real final answer.") });
    if (!final) expect(JSON.stringify(outcome.inferenceBodies.at(-1))).toContain("ran out of credits");
    // The balance is snapshotted once, in its durable step; replays only re-check permission.
    const limitStep = createHash("sha1").update("get-worker-credit-limit").digest("hex");
    expect(outcome.stepState[limitStep]).toMatchObject({ data: left });
    expect(mocks.selfCheckWorker.mock.calls[0][0].signal.aborted).toBe(true);
  });

  it("ends a repair at the run's credit limit, well under the cost cap", async () => {
    creditsLeft(10);
    mocks.selfCheckWorker.mockImplementation(async ({ onResponse, signal }) => {
      expect(signal.aborted).toBe(false);
      await onResponse(JSON.stringify({ usage: { prompt_tokens: 5_000, completion_tokens: 5_000 } }));
      expect(signal.aborted).toBe(true);
      return { selfCheck: "skipped (cost budget)", filesChanged: [] };
    });
    const outcome = await run([{ data: withUsage(text("Built the page.")) }]);
    expect(outcome.data).toMatchObject({ status: "unfinished", summary: expect.stringContaining("ran out of credits") });
    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({ agentTaskId: "t1", inputTokens: 6_000, outputTokens: 6_000 });
    expect(mutationArgs("credits:recordRunUsage").at(-1)?.costUsd).toBeCloseTo(0.12, 10);
  });

  it("ends quietly when its task row is gone", async () => {
    MUTATIONS["agentTasks:startTask"] = () => {
      throw new ConvexError({ code: "NOT_FOUND", message: "Task not found" });
    };
    try {
      const outcome = await run([{ data: text("unused") }]);
      expect(outcome.data).toMatchObject({ status: "error", writtenPaths: [] });
      expect(outcome.inferenceBodies).toHaveLength(0);
      expect(mutationArgs("agentTasks:finishTask")).toHaveLength(0);
    } finally {
      MUTATIONS["agentTasks:startTask"] = () => TASK;
    }
  });

  it.each(["worker", "sub-orchestrator"])("meters %s repair turns cumulatively in separate durable steps and stops at its cost cap", async (role) => {
    const modelId = role === "worker" ? "anthropic/claude-haiku-5.5" : "anthropic/claude-sonnet-5.5";
    MUTATIONS["agentTasks:startTask"] = () => ({ ...TASK, role, modelId });
    mocks.catalog.mockReturnValue({
      models: [modelId, "x-ai/grok-4.7"].map((id) => ({
        id, name: id, vendor: "a", provider: "openrouter", providerModelId: id, vision: false, tools: "reported",
        pricing: { mode: "blended", usdPerMTok: 100 }, access: "everyone", hidden: id === modelId,
      })),
      defaultModelId: "x-ai/grok-4.7", utilityModelId: "x-ai/grok-4.7",
    });
    mocks.selfCheckWorker.mockImplementation(async ({ onResponse, signal }) => {
      expect(signal.aborted).toBe(false);
      await onResponse(JSON.stringify({ usage: { prompt_tokens: 500, completion_tokens: 500 } }));
      expect(signal.aborted).toBe(false);
      await onResponse(JSON.stringify({ usage: { prompt_tokens: 10_000, completion_tokens: 10_000 } }));
      expect(signal.aborted).toBe(true);
      return { selfCheck: "skipped (cost budget)", filesChanged: [] };
    });
    try {
      const outcome = await run([{ data: withUsage(text("Built the page.")) }]);
      expect(outcome.finalType).toBe("function-resolved");
      const records = mutationArgs("credits:recordRunUsage");
      expect(records).toHaveLength(3);
      expect(records[0]).toMatchObject({ inputTokens: 1_000, outputTokens: 1_000, costUsd: 0.2 });
      expect(records[1]).toMatchObject({ inputTokens: 1_500, outputTokens: 1_500 });
      expect(records[1].costUsd).toBeCloseTo(0.3, 10);
      expect(records[2]).toMatchObject({
        messageId: "m1", agentTaskId: "t1", source: "platform", modelId,
        inputTokens: 11_500, outputTokens: 11_500, costUsd: 2.3,
      });
    } finally {
      MUTATIONS["agentTasks:startTask"] = () => TASK;
    }
  });

  it("is cancelled with its parent message or on its own timeout, with per-owner concurrency at the plan limit", () => {
    const { opts } = swarmWorker as unknown as { opts: { cancelOn: unknown; concurrency: unknown } };
    expect(opts.cancelOn).toEqual([
      { event: "message/cancel", if: "event.data.parentMessageId == async.data.messageId" },
      {
        event: "agent-task/cancel",
        if: "event.data.agentTaskId == async.data.agentTaskId || event.data.parentAgentTaskId == async.data.agentTaskId",
      },
    ]);
    // One cancelOn entry per event name.
    const events = (opts.cancelOn as Array<{ event: string }>).map(({ event }) => event);
    expect(new Set(events).size).toBe(events.length);
    expect(opts.concurrency).toEqual([{ key: "event.data.ownerId", limit: 5 }]);
  });
});

describe("swarmWorker as a sub-orchestrator", () => {
  const SUB = { ...TASK, taskId: "shop", title: "Shop", brief: "Build the shop.", ownedPaths: ["src/shop/"], role: "sub-orchestrator", modelId: "anthropic/claude-sonnet-5.5" };
  const CHILDREN = {
    tasks: [
      { id: "cart", title: "Cart", brief: "Build the cart.", ownedPaths: ["src/shop/cart/"] },
      { id: "list", title: "List", brief: "Build the product list.", ownedPaths: ["src/shop/list.tsx"] },
    ],
  };
  // Over the cap: the oldest text goes, the newest request (the tail) stays.
  const LONG_REQUEST = `${"old ".repeat(MAX_ORIGINAL_PROMPT_CHARS)}NEWEST REQUEST`;
  const CART = { status: "done", summary: "Built the cart.", writtenPaths: ["src/shop/cart/cart.tsx"] };
  const LIST = { status: "done", summary: "Built the list.", writtenPaths: ["src/shop/list.tsx"] };
  const PRICED = (id: string, usdPerMTok: number) => ({
    id, name: id, vendor: "a", provider: "openrouter", providerModelId: id, vision: false, tools: "reported",
    pricing: { mode: "blended", usdPerMTok }, access: "everyone", hidden: id !== "x-ai/grok-4.7",
  });

  beforeEach(() => {
    MUTATIONS["agentTasks:startTask"] = () => SUB;
    MUTATIONS["agentTasks:createTasks"] = ({ tasks }) => (tasks as unknown[]).map((_, i) => `child_${i}`);
    mocks.catalog.mockReturnValue({
      models: [PRICED("anthropic/claude-haiku-5.5", 2), PRICED("anthropic/claude-sonnet-5.5", 10), PRICED("x-ai/grok-4.7", 1)],
      defaultModelId: "x-ai/grok-4.7",
      utilityModelId: "x-ai/grok-4.7",
    });
    return () => {
      MUTATIONS["agentTasks:startTask"] = () => TASK;
      delete MUTATIONS["agentTasks:createTasks"];
    };
  });

  it("delegates inside its paths to depth-2 workers, integrates, and is billed at Sonnet", async () => {
    const outcome = await run([
      { data: withUsage(toolCall("delegateTasks", CHILDREN)) }, // 2,000 tokens at Sonnet's $10/MTok
      { data: toolCall("writeFiles", { files: [{ path: "src/shop/index.tsx", content: "export {};\n" }] }) },
      { data: text("Built the shop.") },
    ], { originalPrompt: LONG_REQUEST, projectGuidance: "GUIDANCE" }, [CART, LIST]);

    expect(outcome.finalType).toBe("function-resolved");
    const [request] = outcome.inferenceBodies as Array<{ messages: Array<{ content: unknown }>; tools: Array<{ function: { name: string } }> }>;
    expect(request.tools.map((tool) => tool.function.name)).toContain("delegateTasks");
    const [shared] = request.messages[0].content as SystemBlock[];
    expect(shared).toMatchObject({ cache_control: { type: "ephemeral" } });
    expect(shared.text).toContain("[swarm-worker]");
    expect(shared.text).toContain("[swarm-suborchestrator]");

    expect(mutationArgs("agentTasks:createTasks")).toEqual([expect.objectContaining({
      messageId: "m1",
      tasks: [
        expect.objectContaining({ taskId: "shop/cart", parentTaskId: "shop", role: "worker", modelId: "anthropic/claude-haiku-5.5" }),
        expect.objectContaining({ taskId: "shop/list", parentTaskId: "shop", role: "worker" }),
      ],
    })]);
    // Children carry both parent ids, so message and sub-orchestrator cancellation reach them.
    const [{ payload }] = outcome.invocations as Array<{ payload: { data: { originalPrompt: string } } }>;
    expect(payload.data.originalPrompt).toHaveLength(MAX_ORIGINAL_PROMPT_CHARS);
    expect(payload.data.originalPrompt).toMatch(/^\[truncated\] .*NEWEST REQUEST$/);
    expect(outcome.invocations).toEqual([
      expect.objectContaining({ payload: { data: expect.objectContaining({ agentTaskId: "child_0", parentAgentTaskId: "t1", parentMessageId: "m1", ownerId: "user_1", depth: 2, originalPrompt: capOriginalPrompt(LONG_REQUEST), projectGuidance: "GUIDANCE" }) }, timeout: "9m" }),
      expect.objectContaining({ payload: { data: expect.objectContaining({ agentTaskId: "child_1", parentAgentTaskId: "t1", depth: 2 }) }, timeout: "9m" }),
    ]);
    expect(outcome.data).toMatchObject({
      status: "done",
      writtenPaths: ["src/shop/cart/cart.tsx", "src/shop/list.tsx", "src/shop/index.tsx"],
    });
    // Its own ledger row, at the sub-orchestrator's (Sonnet) price.
    expect(mutationArgs("credits:recordRunUsage")[0]).toMatchObject({ agentTaskId: "t1", messageId: "m1", modelId: "anthropic/claude-sonnet-5.5" });
    // What a Stop during the call would charge, to the same task and model.
    const [{ agentTaskId, call }] = mocks.reply.mock.calls[0] as [{ agentTaskId: string; call: Record<string, unknown> }];
    expect({ agentTaskId, call }).toMatchObject({ agentTaskId: "t1", call: { source: "platform", modelId: "anthropic/claude-sonnet-5.5" } });
    expect(call.inputTokens).toBeGreaterThan(1_000);
    expect(call.cacheReadTokens).toBeGreaterThan(0);
    expect(mutationArgs("credits:recordRunUsage")[0].costUsd).toBeCloseTo(0.02, 10);
  });

  it("refuses children outside its paths and overlapping siblings", async () => {
    const outcome = await run([
      { data: toolCall("delegateTasks", { tasks: [CHILDREN.tasks[0], { ...CHILDREN.tasks[1], ownedPaths: ["src/pages/list.tsx"] }] }) },
      { data: toolCall("delegateTasks", { tasks: [CHILDREN.tasks[0], { ...CHILDREN.tasks[1], ownedPaths: ["src/shop/cart/x.tsx"] }] }) },
      { data: text("Built it myself.") },
    ]);

    const tool = (outcome.inferenceBodies.at(-1) as { messages: Array<{ role: string; content: string }> }).messages
      .filter((m) => m.role === "tool").map((m) => String((JSON.parse(m.content) as { data: unknown }).data));
    expect(tool[0]).toMatch(/outside your owned paths/);
    expect(tool[1]).toMatch(/overlap/);
    expect(outcome.invocations).toEqual([]);
  });

  it("builds it itself when the swarm is at its agent limit", async () => {
    MUTATIONS["agentTasks:createTasks"] = () => {
      throw new ConvexError({ code: "LIMIT_EXCEEDED", message: "Too many swarm agents" });
    };
    const outcome = await run([{ data: toolCall("delegateTasks", CHILDREN) }, { data: text("Built it myself.") }]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(JSON.stringify(outcome.inferenceBodies.at(-1))).toContain("already runs 8 agents");
    expect(outcome.invocations).toEqual([]);
  });

  it("offers no delegateTasks at depth 2", async () => {
    const outcome = await run([{ data: text("Done.") }], { depth: 2 });

    const [request] = outcome.inferenceBodies as Array<{ messages: Array<{ content: unknown }>; tools: Array<{ function: { name: string } }> }>;
    expect(request.tools.map((tool) => tool.function.name)).not.toContain("delegateTasks");
    const [shared] = request.messages[0].content as SystemBlock[];
    expect(shared.text).toContain("[swarm-worker]");
    expect(shared.text).not.toContain("[swarm-suborchestrator]");
  });

  it("refuses a depth-2 delegateTasks call", async () => {
    const tool = createDelegateTasksTool({
      internalKey: "ik", projectId: "p1" as never, messageId: "m1" as never, ownerId: "user_1", model: { modelId: "x" },
      parent: { taskId: "shop/cart", agentTaskId: "child_0" as never, ownedPaths: ["src/shop/cart/"], depth: 2 },
    });
    expect(await tool.handler(CHILDREN as never, {} as never)).toMatch(/^Error: Workers cannot delegate/);
  });
});

describe("swarm cancellation", () => {
  // The CEL `a == b || c == d` of cancelOn, with `event` the run's trigger and `async` the cancel event.
  const cancels = (data: Record<string, unknown>, cancel: Record<string, unknown>, event = "message/cancel") => {
    const { opts } = swarmWorker as unknown as { opts: { cancelOn: Array<{ event: string; if: string }> } };
    const value = (path: string) => path.split(".").slice(1)
      .reduce<unknown>((o, key) => (o as Record<string, unknown>)?.[key], { event: { data }, async: { data: cancel } }[path.split(".")[0]]);
    return opts.cancelOn.some((rule) => rule.event === event && rule.if.split(" || ").some((clause) => {
      const [left, right] = clause.split(" == ").map(value);
      return left !== undefined && left === right;
    }));
  };

  it("matches a top-level task and a sub-orchestrator's child alike, and no other message", () => {
    const top = { parentMessageId: "m1", agentTaskId: "t1", depth: 1 };
    const child = { parentMessageId: "m1", agentTaskId: "child_0", depth: 2 };
    expect(cancels(top, { messageId: "m1" })).toBe(true);
    expect(cancels(child, { messageId: "m1" })).toBe(true);
    expect(cancels(child, { messageId: "m2" })).toBe(false);
  });

  it("cancels a sub-orchestrator and its children without stopping sibling tasks", () => {
    const cancel = { agentTaskId: "t1" };
    const child = { parentMessageId: "m1", agentTaskId: "child_0", parentAgentTaskId: "t1", depth: 2 };
    expect(cancels({ agentTaskId: "t1" }, cancel, "agent-task/cancel")).toBe(true);
    expect(cancels(child, cancel, "agent-task/cancel")).toBe(true);
    expect(cancels({ ...child, agentTaskId: "child_1" }, cancel, "agent-task/cancel")).toBe(true);
    expect(cancels({ agentTaskId: "t2" }, cancel, "agent-task/cancel")).toBe(false);
    expect(cancels({ ...child, parentAgentTaskId: "t2" }, cancel, "agent-task/cancel")).toBe(false);
  });
});

it("finishes past zero and replays a done task's memoized result for the bound execution", async () => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  let done = false;
  mocks.catalog.mockReturnValue({ models: [{ id: "model", name: "Model", vendor: "x", provider: "openrouter", providerModelId: "model", vision: false,
    tools: "reported", access: "everyone", hidden: false, pricing: { mode: "blended", usdPerMTok: 10 } }], defaultModelId: "model", utilityModelId: "model" });
  mocks.account.mockReturnValue({ plan: "free", periodStartsAt: Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1), periodUsed: 20,
    dayStartsAt: new Date().setUTCHours(0, 0, 0, 0), dayUsed: 20 });
  mocks.query.mockImplementation(async ref => getFunctionName(ref) === "system:getProjectById" ? { ownerId: "owner" } : []);
  mocks.mutation.mockImplementation(async (ref, args) => {
    if (getFunctionName(ref) === "credits:workerAdmission") return { allowed: true, continuation: true, runModel: { modelId: "model", label: "Model" } };
    if (getFunctionName(ref) === "agentTasks:finishTask") done = true;
    return MUTATIONS[getFunctionName(ref)]?.(args) ?? null;
  });
  const outcome = await run([{ data: withUsage(toolCall("listFiles")) }, { data: text("Original successful result.") }]);
  expect(done).toBe(true);
  expect(outcome.finalType).toBe("function-resolved");
  expect(outcome.data).toMatchObject({ status: "done", summary: "Original successful result." });
  expect(outcome.inferenceBodies).toHaveLength(2);
  expect(JSON.stringify(outcome.inferenceBodies)).not.toContain("ran out of credits");
});

it.each(["processing", "completed", "cancelled"])("reconstructs an old finished worker with parent %s without new inference", async parentStatus => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  const steps = [{ id: "write", kind: "tool", tool: "writeFiles", targets: ["src/pages/home.tsx"], status: "done", startedAt: 1 }];
  mocks.mutation.mockImplementation(async (ref, args) => {
    if (getFunctionName(ref) === "credits:workerAdmission") {
      expect(args.legacyStarted).toBe(true);
      return { allowed: false, continuation: false, legacyResult: { summary: "Unfinished (step or cost cap): Original result.", steps, selfCheck: "scoped-ok" } };
    }
    throw new Error(`Unexpected mutation while parent is ${parentStatus}`);
  });
  const start = createHash("sha1").update("start-worker").digest("hex");
  const finish = createHash("sha1").update("finish-worker").digest("hex");
  const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [], "", {
    parentMessageId: "m1", agentTaskId: "t1", projectId: "p1",
  }, { fn: swarmWorker, initialStepState: { [start]: { id: start, data: TASK }, [finish]: { id: finish, data: null } } });
  expect(outcome.finalType).toBe("function-resolved");
  expect(outcome.data).toEqual({ status: "unfinished", summary: "Unfinished (step or cost cap): Original result.", writtenPaths: ["src/pages/home.tsx"], selfCheck: "scoped-ok" });
  expect(outcome.inferenceBodies).toEqual([]);
  expect(mocks.catalog).not.toHaveBeenCalled();
  expect(mocks.entitlement).not.toHaveBeenCalled();
});
it("does not reconstruct a legacy terminal result without a memoized finish", async () => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  mocks.mutation.mockResolvedValue({ allowed: false, continuation: false, legacyResult: { summary: "Done", steps: [] } });
  const start = createHash("sha1").update("start-worker").digest("hex");
  const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [], "", { parentMessageId: "m1", agentTaskId: "t1" }, {
    fn: swarmWorker, initialStepState: { [start]: { id: start, data: TASK } },
  });
  expect(outcome.finalType).toBe("function-rejected");
  expect(outcome.inferenceBodies).toEqual([]);
  expect(mocks.catalog).not.toHaveBeenCalled();
});
it("replays a complete pre-rollout worker history after finish without resolving a model", async () => {
  const finished = await run([{ data: toolCall("listFiles") }, { data: text("Original completed reply.") }]);
  expect(finished.finalType).toBe("function-resolved");
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  mocks.catalog.mockClear();
  mocks.mutation.mockImplementation(async ref => {
    if (getFunctionName(ref) === "credits:workerAdmission") return { allowed: false, continuation: false, legacyResult: { summary: "Original completed reply.", steps: [] } };
    throw new Error("Legacy replay must not write");
  });
  const replay = await drive({ modelId: "x-ai/grok-4.7" }, [], "", { parentMessageId: "m1", agentTaskId: "t1" }, { fn: swarmWorker, initialStepState: finished.stepState });
  expect(replay.finalType).toBe("function-resolved");
  expect(replay.data).toEqual(finished.data);
  expect(replay.inferenceBodies).toEqual([]);
  expect(mocks.catalog).not.toHaveBeenCalled();
});
it("cannot reconstruct an old done task from a fresh start in a second execution", async () => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  mocks.mutation.mockImplementation(async (ref, args) => {
    if (getFunctionName(ref) === "agentTasks:startTask") return { ...TASK, status: "done" };
    if (getFunctionName(ref) === "credits:workerAdmission") {
      expect(args.legacyStarted).toBe(false);
      return { allowed: false, continuation: false };
    }
    // Only for a task that the user stopped.
    if (getFunctionName(ref) === "agentTasks:confirmStop") return null;
    throw new Error("Unexpected terminal task write");
  });
  const outcome = await run([]);
  expect(outcome.finalType).toBe("function-resolved");
  expect(outcome.data).toMatchObject({ status: "error" });
  expect(outcome.inferenceBodies).toEqual([]);
  expect(mocks.catalog).not.toHaveBeenCalled();
});

it("retains persisted self-check repair paths after sync failure while excluding ordinary failed edits", async () => {
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
  const steps = [
    selfCheckStep({ id: "repair:1", phase: "repair", attempt: 1, status: "error", filesChanged: ["src/pages/repaired.tsx"], reason: "Sandbox sync failed after persistence" }, 1),
    { id: "call_editFile", kind: "tool", tool: "editFile", targets: ["src/pages/not-written.tsx"], status: "error", startedAt: 1 },
  ];
  mocks.mutation.mockImplementation(async ref => {
    if (getFunctionName(ref) === "credits:workerAdmission") return { allowed: false, continuation: false, legacyResult: { summary: "Original result.", selfCheck: "scoped-failed", steps } };
    throw new Error("Legacy result reconstruction cannot write");
  });
  const start = createHash("sha1").update("start-worker").digest("hex");
  const finish = createHash("sha1").update("finish-worker").digest("hex");
  const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [], "", { parentMessageId: "m1", agentTaskId: "t1" }, {
    fn: swarmWorker, initialStepState: { [start]: { id: start, data: TASK }, [finish]: { id: finish, data: null } },
  });
  expect(outcome.finalType).toBe("function-resolved");
  expect(outcome.data).toEqual({ status: "done", summary: "Original result.", selfCheck: "scoped-failed", writtenPaths: ["src/pages/repaired.tsx"] });
  expect(outcome.inferenceBodies).toEqual([]);
  expect(mocks.catalog).not.toHaveBeenCalled();
});

describe("access changes while a worker runs", () => {
  const ALLOWED = { plan: "pro", platformAllowed: true, reason: null, creditsLeft: 20, dayLeft: null };
  const HOLD = { ...ALLOWED, platformAllowed: false, reason: "on_hold", creditsLeft: 0 };
  const WRITE = { data: withUsage(toolCall("writeFiles", { files: [{ path: "src/pages/home.tsx", content: "export default () => null;\n" }] })) };
  const catalog = (defaultModelId: string, pricing?: object) => ({
    models: ["anthropic/claude-haiku-5.5", "x-ai/grok-4.7", "other"].map((id) => ({
      id, name: id, vendor: "a", provider: "openrouter", providerModelId: id, vision: false, tools: "reported",
      pricing, access: "everyone", hidden: false,
    })),
    defaultModelId, utilityModelId: "x-ai/grok-4.7",
  });
  const PRICE = { mode: "blended", usdPerMTok: 1 };

  it("stops before its next call on a hold, and reports what it wrote and used", async () => {
    mocks.entitlement.mockReturnValueOnce(ALLOWED).mockReturnValue(HOLD);
    const outcome = await run([WRITE, { data: text("Built it.") }]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(1);
    const summary = `Unfinished: ${PLATFORM_UNAVAILABLE_MESSAGE}`;
    expect(outcome.data).toEqual({ status: "unfinished", summary, writtenPaths: ["src/pages/home.tsx"] });
    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({ agentTaskId: "t1", inputTokens: 1_000, outputTokens: 1_000 });
    expect(mutationArgs("agentTasks:finishTask")).toEqual([expect.objectContaining({ status: "done", summary })]);
    expect(mocks.selfCheckWorker).not.toHaveBeenCalled();
  });

  it("fails for a retry when access can't be read, and the retry reports once", async () => {
    mocks.entitlement.mockReturnValueOnce(ALLOWED).mockImplementation(() => { throw new Error("Policy unavailable"); });
    const failed = await run([WRITE, { data: text("Built it.") }]);
    expect(failed).toMatchObject({ finalType: "function-rejected", retriable: true });
    expect(failed.inferenceBodies).toHaveLength(1);
    expect(mutationArgs("agentTasks:finishTask")).toEqual([]);

    mocks.entitlement.mockReset().mockReturnValue(ALLOWED);
    const retried = await run([{ data: text("Built it.") }], {}, [], { initialStepState: failed.stepState, attempt: 1 });
    expect(retried.data).toEqual({ status: "done", summary: "Built it.", writtenPaths: ["src/pages/home.tsx"] });
    expect(retried.inferenceBodies).toHaveLength(1);
    expect(mutationArgs("agentTasks:finishTask")).toEqual([expect.objectContaining({ status: "done", summary: "Built it." })]);
  });

  it("reports unfinished at the first retry when the provider refuses the platform's key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 403 })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const outcome = await run([{ data: text("Built it.") }], {}, [], { attempt: 1 });
    vi.unstubAllGlobals();

    expect(outcome.inferenceBodies).toEqual([]);
    expect(outcome.data).toMatchObject({ status: "unfinished", summary: `Unfinished: ${AI_NOT_CONFIGURED_MESSAGE}` });
  });

  it("makes no call for a swarm admitted before the hold", async () => {
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    mocks.catalog.mockReturnValue(catalog("x-ai/grok-4.7", PRICE));
    mocks.entitlement.mockReturnValue(HOLD);
    mocks.mutation.mockImplementation(async (ref, args) => getFunctionName(ref) === "credits:workerAdmission"
      ? { allowed: true, continuation: true, runModel: { modelId: "x-ai/grok-4.7", label: "Grok" } } : MUTATIONS[getFunctionName(ref)]?.(args) ?? null);
    const outcome = await run([{ data: text("Built it.") }]);

    expect(outcome.inferenceBodies).toEqual([]);
    expect(outcome.data).toMatchObject({ status: "unfinished", summary: `Unfinished: ${PLATFORM_UNAVAILABLE_MESSAGE}` });
  });

  it("refuses the self-check's repair call and tells the check to stop", async () => {
    let refusal: unknown;
    mocks.selfCheckWorker.mockImplementation(async ({ model, signal }) => {
      mocks.entitlement.mockReturnValue(HOLD);
      refusal = await createAgent({ name: "repair", system: "Fix it.", model }).run("Fix it.").catch((error: unknown) => error);
      expect(signal.aborted).toBe(true);
      return { selfCheck: "skipped (check unavailable)", filesChanged: [] };
    });
    const outcome = await run([WRITE, { data: text("Built it.") }]);
    expect(refusal).toMatchObject({ message: PLATFORM_UNAVAILABLE_MESSAGE });
    expect(outcome.inferenceBodies).toHaveLength(2);
    expect(outcome.data).toMatchObject({ status: "unfinished", summary: `Unfinished: ${PLATFORM_UNAVAILABLE_MESSAGE}` });
  });

  it("reports unfinished when the parent reply ends during self-check repair", async () => {
    mocks.selfCheckWorker.mockImplementation(async ({ model, signal }) => {
      mocks.reply.mockReturnValue({ status: "completed" });
      await createAgent({ name: "repair", system: "Fix it.", model }).run("Fix it.").catch(() => undefined);
      expect(signal.aborted).toBe(true);
      return { selfCheck: "skipped (check unavailable)", filesChanged: [] };
    });
    const outcome = await run([WRITE, { data: text("Built it.") }]);
    expect(outcome.inferenceBodies).toHaveLength(2);
    expect(outcome.data).toMatchObject({ status: "unfinished", summary: expect.stringMatching(/^Unfinished:/) });
  });

  it("stays on its task's model when the plan lapses and the default changes", async () => {
    vi.stubEnv("CODENAYA_BILLING_ENABLED", "true");
    mocks.catalog.mockReturnValue(catalog("other", PRICE));
    mocks.entitlement.mockReturnValue({ ...ALLOWED, plan: "free" });
    const outcome = await run([WRITE, { data: text("Built it.") }]);

    expect(outcome.data).toMatchObject({ status: "done" });
    expect((outcome.inferenceBodies as Array<{ model: string }>).map(({ model }) => model)).toEqual([TASK.modelId, TASK.modelId]);
  });

  it("fails for good, without a retry, when its model is refused", async () => {
    vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
    mocks.catalog.mockReturnValue(catalog("x-ai/grok-4.7")); // No price: refused while credits are enforced.
    mocks.mutation.mockImplementation(async (ref, args) => getFunctionName(ref) === "credits:workerAdmission"
      ? { allowed: true, continuation: true, runModel: { modelId: "x-ai/grok-4.7", label: "Grok" } } : MUTATIONS[getFunctionName(ref)]?.(args) ?? null);
    const outcome = await run([{ data: text("Built it.") }]);

    expect(outcome).toMatchObject({ finalType: "function-rejected", retriable: false, inferenceBodies: [] });
  });
});
