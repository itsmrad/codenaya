/** What ends a healthy long run today, with a fake model. This is current behaviour, not the goal. */

import { createTool } from "@inngest/agent-kit";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), catalog: vi.fn(), buildMcp: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog), mutation: withEntitlement(mocks.mutation) } };
});

vi.mock("@/features/integrations/server/mcp/build-agent-tools", async (original) => ({
  ...(await original<object>()),
  buildMcpAgentTools: mocks.buildMcp,
}));

// Every request replays the whole run, so the real 750 steps take a minute.
vi.mock("./constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./constants")>()),
  MAX_RUN_INNGEST_STEPS: 200,
}));

import type { McpApprovalGate } from "@/features/integrations/adapters/agentkit";

import { BUILD_RESERVE_NUDGE } from "./build-check-gate";
import { BUILD_CHECK_RESERVE_INNGEST_STEPS, MAX_AGENT_STEPS, MAX_RUN_INNGEST_STEPS, STEP_BUDGET_NOTE } from "./constants";
import { drive, type Inference, type Outcome, toolCall } from "./process-message.driver";

const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: "Existing chat" }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => [],
  "files:getBuildFiles": () => [],
  "system:getProjectSkills": () => [],
};

interface ChatBody {
  messages: Array<{ role: string; content: unknown }>;
  tools?: unknown[];
  tool_choice?: unknown;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.stubEnv("E2B_API_KEY", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockResolvedValue(null);
});
afterEach(() => vi.useRealTimers());

/** A turn with `calls` tool calls, unlike any other turn's: the same ones again would read as a loop. */
const busyTurn = (turn: number, calls: number, tool = "listFiles"): Inference => {
  const data = toolCall(tool);
  const [choice] = data.choices;
  const [call] = choice.message.tool_calls;
  choice.message.tool_calls = Array.from({ length: calls }, (_, i) => ({
    ...call, id: `call_${turn}_${i}`, function: { ...call.function, arguments: JSON.stringify({ turn, call: i, fileIds: ["f1"] }) },
  }));
  return { data };
};

/** Drives a model that always has more to do, in slices, since one `drive` stops after 300 requests. */
const driveBusyModel = async (callsPerTurn: number, tool?: string, onSleep?: () => void): Promise<Outcome & { bodies: ChatBody[] }> => {
  const bodies: ChatBody[] = [];
  let stepState: Record<string, unknown> = {};
  for (;;) {
    let requests = 0;
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, Array.from({ length: 200 }, (_, turn) => busyTurn(turn, callsPerTurn, tool)), "Build it all", {}, {
      onSleep,
      initialStepState: stepState,
      cancelWhen: () => ++requests > 200,
    });
    bodies.push(...(outcome.inferenceBodies as ChatBody[]));
    stepState = outcome.stepState;
    if (outcome.finalType !== "cancelled") return { ...outcome, bodies };
  }
};

describe("a run that always has more to do", () => {
  it("ends with a summary near the limit on Inngest's steps, before its turns run out", async () => {
    const outcome = await driveBusyModel(4);

    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.bodies.length).toBeLessThan(MAX_AGENT_STEPS);
    const steps = Object.keys(outcome.stepState).length;
    expect(steps).toBeGreaterThan(MAX_RUN_INNGEST_STEPS);
    expect(steps).toBeLessThan(MAX_RUN_INNGEST_STEPS + 50);
    expect(outcome.bodies.at(-1)).toMatchObject({ tool_choice: "none" });
    expect(outcome.bodies.at(-1)?.messages.at(-1)).toEqual({ role: "user", content: STEP_BUDGET_NOTE });

    const ending = mocks.mutation.mock.calls
      .filter(([ref]) => getFunctionName(ref) === "system:updateMessageContent")
      .map(([, args]) => args);
    expect(ending.at(-1)).not.toHaveProperty("outcome", "error");
  }, 120_000);

  it("is asked for its build check shortly before that limit", async () => {
    mocks.query.mockImplementation(async (ref) =>
      getFunctionName(ref) === "system:getFileById" ? { _id: "f1", name: "old.ts", type: "file" } : QUERIES[getFunctionName(ref)]?.());
    const { bodies } = await driveBusyModel(4, "deleteFiles");

    const asked = bodies.findIndex(({ messages }) => messages.at(-1)?.content === BUILD_RESERVE_NUDGE);
    const stepsPerTurn = MAX_RUN_INNGEST_STEPS / bodies.length;
    expect(asked).toBeGreaterThan(0);
    // The reserve's worth of turns is left, give or take one.
    expect(Math.abs(bodies.length - 1 - asked - BUILD_CHECK_RESERVE_INNGEST_STEPS / stepsPerTurn)).toBeLessThan(2);
  }, 120_000);

  it.each([1, 8])("counts the time spent waiting for approvals, %i in one reply", async (callsPerTurn) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let sleepMs = 0;
    const rows = new Map<string, number>();
    mocks.mutation.mockImplementation(async (ref, args) => {
      if (getFunctionName(ref) !== "system:createMcpApproval") return null;
      rows.set(args.mcpInvocationId, Date.now());
      return args.mcpInvocationId;
    });
    mocks.query.mockImplementation(async (ref, args) => {
      const name = getFunctionName(ref);
      if (name === "system:getProjectMcpConnections") return [{ link: { _id: "pc1" }, connection: { _id: "uc1", authMode: "api_key" } }];
      // Each takes the user 14 minutes.
      if (name === "system:getMcpApproval") {
        return { status: Date.now() - rows.get(args.approvalId)! < 14 * 60_000 ? "pending" : "approved", expiresAt: Infinity, messageId: "m1" };
      }
      return QUERIES[name]?.();
    });
    mocks.buildMcp.mockImplementation(async ({ approvalGate }: { approvalGate: McpApprovalGate }) => ({
      tools: [createTool({
        name: "supabase__migrate",
        description: "Migrate",
        handler: async (input, { step }) => {
          const { turn, call } = input as { turn: number; call: number };
          const id = `${turn}-${call}`;
          const { approved, reason } = await approvalGate({
            server: { displayName: "Supabase" } as never, toolName: "migrate", args: {}, invocation: { invocationId: id } as never,
            runner: {
              run: (name, fn) => step!.run(`${id}:${name}`, fn) as never,
              sleep: async (name, ms) => {
                sleepMs = ms;
                await step!.sleep(`${id}:${name}`, ms);
              },
            },
          });
          return approved ? "ok" : reason;
        },
      })],
      connectedSummaries: [], connectedServices: [], warnings: [], baselinesToRecord: [], reauthConnectionIds: [],
    }));

    const outcome = await driveBusyModel(callsPerTurn, "supabase__migrate", () => vi.setSystemTime(Date.now() + sleepMs));

    expect(outcome.finalType).toBe("function-resolved");
    const steps = Object.keys(outcome.stepState).length;
    expect(rows.size).toBeGreaterThan(3);
    expect(steps).toBeGreaterThan(MAX_RUN_INNGEST_STEPS);
    // Room for the wait in progress, and what follows it.
    expect(steps).toBeLessThan(MAX_RUN_INNGEST_STEPS + 70);
    expect(outcome.bodies.at(-1)).toMatchObject({ tool_choice: "none" });
  }, 120_000);
});
