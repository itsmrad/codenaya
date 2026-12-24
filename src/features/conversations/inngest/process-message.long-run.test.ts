/** What ends a healthy long run today, with a fake model. This is current behaviour, not the goal. */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), catalog: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog), mutation: withEntitlement(mocks.mutation) } };
});

// Every request replays the whole run, so the real 750 steps take a minute.
vi.mock("./constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./constants")>()),
  MAX_RUN_INNGEST_STEPS: 200,
}));

import { MAX_AGENT_STEPS, MAX_RUN_INNGEST_STEPS, STEP_BUDGET_NOTE } from "./constants";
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

/** A turn with `calls` tool calls, unlike any other turn's: the same ones again would read as a loop. */
const busyTurn = (turn: number, calls: number): Inference => {
  const data = toolCall("listFiles");
  const [choice] = data.choices;
  const [call] = choice.message.tool_calls;
  choice.message.tool_calls = Array.from({ length: calls }, (_, i) => ({
    ...call, id: `call_${turn}_${i}`, function: { ...call.function, arguments: JSON.stringify({ turn }) },
  }));
  return { data };
};

/** Drives a model that always has more to do, in slices, since one `drive` stops after 300 requests. */
const driveBusyModel = async (callsPerTurn: number): Promise<Outcome & { bodies: ChatBody[] }> => {
  const bodies: ChatBody[] = [];
  let stepState: Record<string, unknown> = {};
  for (;;) {
    let requests = 0;
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, Array.from({ length: 200 }, (_, turn) => busyTurn(turn, callsPerTurn)), "Build it all", {}, {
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
});
