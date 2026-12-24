/**
 * What ends a healthy long run today, reproduced with a fake model.
 * These describe current behaviour, not the goal: the fix for each limit
 * changes its test (see research/long-runs.md in the run's notes).
 */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), catalog: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog), mutation: withEntitlement(mocks.mutation) } };
});

import { STEP_BUDGET_NOTE } from "./constants";
import { drive, type Outcome, toolCall } from "./process-message.driver";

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

/** Drives a model that always has more to do, in slices, since one `drive` stops after 300 requests. */
const driveBusyModel = async (): Promise<Outcome & { bodies: ChatBody[] }> => {
  const bodies: ChatBody[] = [];
  let stepState: Record<string, unknown> = {};
  for (;;) {
    let requests = 0;
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: toolCall("listFiles") }], "Build it all", {}, {
      initialStepState: stepState,
      cancelWhen: () => ++requests > 200,
    });
    bodies.push(...(outcome.inferenceBodies as ChatBody[]));
    stepState = outcome.stepState;
    if (outcome.finalType !== "cancelled") return { ...outcome, bodies };
  }
};

describe("a run that needs more than 40 turns", () => {
  it("is told to stop at turn 40 and ends as if it had finished", async () => {
    const outcome = await driveBusyModel();

    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.bodies).toHaveLength(40);
    expect(outcome.bodies.at(-1)).toMatchObject({ tool_choice: "none" });
    expect(outcome.bodies.at(-1)?.messages.at(-1)).toEqual({ role: "user", content: STEP_BUDGET_NOTE });

    const ending = mocks.mutation.mock.calls
      .filter(([ref]) => getFunctionName(ref) === "system:updateMessageContent")
      .map(([, args]) => args);
    expect(ending.at(-1)).not.toHaveProperty("outcome", "error");
  }, 120_000);
});
