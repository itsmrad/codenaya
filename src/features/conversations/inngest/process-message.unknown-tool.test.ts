/**
 * A call to a tool the run doesn't have, in a real `processMessage` run: the
 * model gets an error naming its tools and the run goes on, on every replay.
 */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});

import { PLAN_MODE_TOOLS } from "../plan-mode";
import { drive, text, toolCall } from "./process-message.driver";

const MODEL = { modelId: "x-ai/grok-4.7" };
const QUERIES: Record<string, unknown> = {
  "system:getConversationById": { title: "Existing chat" },
  "system:getProjectById": { ownerId: "user_1" },
  // An existing Next.js project, so the run has no scaffoldViteApp.
  "system:getProjectFiles": ["package.json", "next.config.ts"].map((name) => ({ _id: name, name, type: "file" })),
};

interface ChatBody {
  messages: Array<{ role: string; content: unknown; tool_calls?: Array<{ function: { name: string } }> }>;
  tools: Array<{ function: { name: string } }>;
}

const mutationArgs = (name: string) =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);
const toolNames = (body: ChatBody) => body.tools.map((tool) => tool.function.name);
const toolResult = (body: ChatBody) => String(body.messages.find((message) => message.role === "tool")?.content);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)] ?? []);
  mocks.mutation.mockResolvedValue(null);
});

describe("a call to a tool the run doesn't have", () => {
  it("answers with an error naming the run's tools, and the run finishes", async () => {
    const outcome = await drive(MODEL, [{ data: toolCall("scaffoldViteApp") }, { data: text("Done.") }]);

    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: true } });
    const [first, second] = outcome.inferenceBodies as ChatBody[];
    expect(toolNames(second)).toEqual(toolNames(first));
    expect(toolNames(first)).not.toContain("scaffoldViteApp");
    expect(toolResult(second)).toContain('There is no tool named \\"scaffoldViteApp\\"');
    for (const name of toolNames(first)) expect(toolResult(second)).toContain(name);
    expect(mutationArgs("system:upsertMessageSteps").flatMap(({ steps }) => steps)).toContainEqual(
      expect.objectContaining({ id: "call_scaffoldViteApp", status: "error" }));
    expect(mutationArgs("system:updateMessageContent")).toEqual([expect.objectContaining({ content: "Done." })]);

    const replay = await drive(MODEL, [], undefined, {}, { initialStepState: outcome.stepState });
    expect(replay).toMatchObject({ data: outcome.data, inferenceBodies: [] });
  });

  it("refuses a write in plan mode and names only the read tools", async () => {
    const outcome = await drive(
      MODEL,
      [{ data: toolCall("writeFiles", { files: [{ path: "src/a.ts", content: "export {};" }] }) }, { data: text("The plan.") }],
      "Plan it",
      { mode: "plan" },
    );

    expect(outcome.data).toMatchObject({ success: true });
    const [first, second] = outcome.inferenceBodies as ChatBody[];
    expect(toolNames(first).every((name) => PLAN_MODE_TOOLS.has(name))).toBe(true);
    expect(toolResult(second)).toContain(`Your tools: ${toolNames(first).join(", ")}.`);
    expect(mutationArgs("system:createFiles")).toEqual([]);
    // The refused write changed nothing, so no build check is asked for or noted.
    expect(outcome.inferenceBodies).toHaveLength(2);
    expect(mutationArgs("system:updateMessageContent")).toEqual([expect.objectContaining({ content: "The plan." })]);
  });

  it("sends back a name the provider accepts when the model's had other characters", async () => {
    const outcome = await drive(MODEL, [{ data: toolCall("functions.readFiles") }, { data: text("Done.") }]);

    expect(outcome.data).toMatchObject({ success: true });
    const second = outcome.inferenceBodies[1] as ChatBody;
    expect(second.messages.flatMap((message) => message.tool_calls ?? []).map((call) => call.function.name))
      .toEqual(["unknown_functions_readFiles"]);
  });
});
