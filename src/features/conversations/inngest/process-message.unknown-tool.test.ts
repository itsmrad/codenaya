/**
 * A call to a tool the run doesn't have, in a real `processMessage` run: the
 * model gets an error naming its tools and the run goes on, on every replay.
 */

import { createHash } from "node:crypto";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), mcp: vi.fn(), executeMcp: vi.fn(), refresh: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});

vi.mock("@/features/integrations/server/mcp/build-agent-tools", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/integrations/server/mcp/build-agent-tools")>()),
  buildMcpAgentTools: mocks.mcp,
}));

vi.mock("@/features/integrations/server/oauth/refresh-connections", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/integrations/server/oauth/refresh-connections")>()),
  refreshExpiredOAuthConnections: mocks.refresh,
}));

import { buildIntegrationsPromptSection } from "@/features/integrations/server/mcp/build-agent-tools";
import { createTool } from "@inngest/agent-kit";
import { z } from "zod";
import { MAX_SAME_ERROR } from "../agent-steps";
import { PLAN_MODE_TOOLS } from "../plan-mode";
import { drive, text, toolCall } from "./process-message.driver";

const MCP_ADMISSION_STEP = createHash("sha1").update("admit-mcp-tool-names").digest("hex");
const MODEL = { modelId: "x-ai/grok-4.7" };
const QUERIES: Record<string, unknown> = {
  "system:getConversationById": { title: "Existing chat" },
  "system:getProjectById": { ownerId: "user_1" },
  // An existing Next.js project, so the run has no scaffoldViteApp.
  "system:getProjectFiles": ["package.json", "next.config.ts"].map((name) => ({ _id: name, name, type: "file" })),
  "chatWaits:kinds": { publish: false, githubChecks: false, bots: [] },
};

interface ChatBody {
  messages: Array<{ role: string; content: unknown; tool_calls?: Array<{ function: { name: string } }> }>;
  tools: Array<{ function: { name: string } }>;
  tool_choice?: string;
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
  mocks.executeMcp.mockResolvedValue("Ran MCP tool.");
  mocks.mcp.mockImplementation(async () => ({
    tools: [], connectedSummaries: [], connectedServices: [], warnings: [], baselinesToRecord: [], reauthConnectionIds: [],
  }));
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

const nullArgsCall = (name: string) => ({
  choices: [{
    message: {
      role: "assistant",
      content: null,
      tool_calls: [{ id: `call_${name}`, type: "function", function: { name, arguments: "null" } }],
    },
    finish_reason: "tool_calls",
  }],
});

describe("a tool call whose arguments parse to null", () => {
  it("lets a known tool's validation answer the model, and the run finishes", async () => {
    const outcome = await drive(MODEL, [{ data: nullArgsCall("readFiles") }, { data: text("Done.") }]);

    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: true } });
    expect(toolResult(outcome.inferenceBodies[1] as ChatBody)).toContain("Provide at least one path");
    expect(mutationArgs("system:updateMessageContent")).toEqual([expect.objectContaining({ content: "Done." })]);
  });

  it.each(["missingTool", "functions.readFiles"])("refuses %s with null input and keeps the run going", async (name) => {
    const outcome = await drive(MODEL, [{ data: nullArgsCall(name) }, { data: text("Done.") }]);

    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: true } });
    expect(toolResult(outcome.inferenceBodies[1] as ChatBody)).toContain("so nothing was done");
    expect(mutationArgs("system:updateMessageContent")).toEqual([expect.objectContaining({ content: "Done." })]);
  });
});

const rawArgsCall = (name: string, args: string) => ({
  choices: [{
    message: {
      role: "assistant",
      content: null,
      tool_calls: [{ id: `call_${name}`, type: "function", function: { name, arguments: args } }],
    },
    finish_reason: "tool_calls",
  }],
});

describe("a tool call whose arguments are broken JSON", () => {
  // The parser used to throw on the saved reply, on every try, so the run failed.
  it("answers the model, writes nothing, and the run finishes", async () => {
    const broken = '{"files":[{"path":"src/a.ts","content":"export';
    const outcome = await drive(MODEL, [{ data: rawArgsCall("writeFiles", broken) }, { data: text("Done.") }]);

    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: true } });
    expect(mutationArgs("system:createFiles")).toEqual([]);
    const second = outcome.inferenceBodies[1] as ChatBody;
    expect(toolResult(second)).toContain("must be an object in valid JSON");
    // A provider refuses a history with broken arguments in it.
    expect(JSON.stringify(second.messages)).toContain('"arguments":"{}"');
    expect(mutationArgs("system:updateMessageContent")).toEqual([expect.objectContaining({ content: "Done." })]);
  });
});

describe("a tool call whose arguments parse to a scalar", () => {
  it.each(["5", "true"])("refuses an MCP tool called with %s and keeps the run going", async (raw) => {
    connectMcp();
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_existing"]));
    const outcome = await drive(MODEL, [{ data: rawArgsCall("mcp_existing", raw) }, { data: text("Done.") }]);

    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: true } });
    expect(mocks.executeMcp).not.toHaveBeenCalled();
    expect(toolResult(outcome.inferenceBodies[1] as ChatBody)).toContain("arguments must be an object");
    expect(mutationArgs("system:updateMessageContent")).toEqual([expect.objectContaining({ content: "Done." })]);
  });
});

const mcpTools = (names: string[]) => ({
  tools: names.map((name) => createTool({ name, description: name, parameters: z.object({}), handler: mocks.executeMcp })),
  connectedSummaries: [], connectedServices: [], warnings: [], baselinesToRecord: [], reauthConnectionIds: [],
});
const connectMcp = () => mocks.query.mockImplementation(async (ref) =>
  getFunctionName(ref) === "system:getProjectMcpConnections"
    ? [{ connection: { authType: "none" }, link: {} }]
    : QUERIES[getFunctionName(ref)] ?? []);

// Stop after the saved inference and its tool result, before asking the model again.
const pauseAfterCall = () => mutationArgs("system:upsertMessageSteps")
  .some(({ steps }) => steps.some((step: { id: string; status: string }) => step.id.startsWith("call_") && (step.status === "error" || step.status === "done")));

describe("MCP admission across real Inngest replays", () => {
  it("never executes a saved unknown call when discovery finds its tool later", async () => {
    connectMcp();
    const first = await drive(MODEL, [{ data: toolCall("mcp_late") }], undefined, {}, { cancelWhen: pauseAfterCall });
    expect(first.finalType).toBe("cancelled");
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_late"]));
    const replay = await drive(MODEL, [{ data: text("Done.") }], undefined, {}, { initialStepState: first.stepState });
    expect(replay.finalType).toBe("function-resolved");
    expect(mocks.executeMcp).not.toHaveBeenCalled();
    const body = replay.inferenceBodies[0] as ChatBody;
    expect(toolNames(body)).not.toContain("mcp_late");
    expect(toolResult(body)).toContain("so nothing was done");
    // Only the names are durable, never client configuration or schemas.
    expect((replay.stepState[MCP_ADMISSION_STEP] as { data: unknown }).data).toEqual([]);
  });

  it.each([false, true])("retries a saved admitted call if its tool vanishes (connection removed: %s)", async (removed) => {
    connectMcp();
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_existing"]));
    const first = await drive(MODEL, [{ data: toolCall("mcp_existing") }], undefined, {}, { cancelWhen: pauseAfterCall });
    expect(first.finalType).toBe("cancelled");
    expect(mocks.executeMcp).toHaveBeenCalled();
    mocks.mcp.mockResolvedValue(mcpTools([]));
    if (removed) mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)] ?? []);
    const replay = await drive(MODEL, [{ data: text("Done.") }], undefined, {}, { initialStepState: first.stepState });
    expect(replay).toMatchObject({ finalType: "function-rejected", retriable: true });
    expect(replay.inferenceBodies).toEqual([]);
    expect((first.stepState[MCP_ADMISSION_STEP] as { data: unknown }).data).toEqual(["mcp_existing"]);
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_existing"]));
    connectMcp();
    const restored = await drive(MODEL, [{ data: text("Done.") }], undefined, {}, { initialStepState: replay.stepState, attempt: 1 });
    expect(restored.finalType).toBe("function-resolved");
    expect((restored.inferenceBodies[0] as ChatBody).messages.some((message) =>
      message.role === "tool" && String(message.content).includes("so nothing was done"))).toBe(false);
  });

  it("asks to reconnect a connection whose key the provider rejected", async () => {
    connectMcp();
    mocks.mcp.mockResolvedValue({ ...mcpTools([]), reauthConnectionIds: ["uc1"] });
    const outcome = await drive(MODEL, [{ data: text("Done.") }]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(mutationArgs("system:updateUserConnectionStatus")).toEqual([expect.objectContaining({
      connectionId: "uc1", status: "needs_reauth", statusMessage: "The provider rejected this key or sign-in. Reconnect the integration.",
    })]);
  });

  it("refreshes a connection's token each time it expires during one run", async () => {
    const connection = { _id: "uc1", authMode: "oauth", tokenExpiresAt: 0 };
    mocks.query.mockImplementation(async (ref) =>
      getFunctionName(ref) === "system:getProjectMcpConnections" ? [{ connection: { ...connection }, link: {} }] : QUERIES[getFunctionName(ref)] ?? []);
    mocks.refresh.mockImplementation(async () => {
      connection.tokenExpiresAt = Date.now() + 60 * 60_000;
      return { refreshedConnectionIds: ["uc1"], warnings: [] };
    });
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_existing"]));
    let run = await drive(MODEL, [{ data: toolCall("mcp_existing") }], undefined, {}, { cancelWhen: pauseAfterCall });
    expect(run.finalType).toBe("cancelled");
    expect(mocks.refresh).toHaveBeenCalledTimes(1);

    for (const [expiresAt, refreshes] of [[1, 2], [2, 3]]) {
      connection.tokenExpiresAt = expiresAt;
      run = await drive(MODEL, [{ data: text("Done.") }], undefined, {}, { initialStepState: run.stepState });
      expect(run.finalType).toBe("function-resolved");
      expect(mocks.refresh).toHaveBeenCalledTimes(refreshes);
    }
  });

  it("keeps an initial connection lookup outage nonfatal and freezes the empty admission", async () => {
    mocks.query.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "system:getProjectMcpConnections") throw new Error("MCP offline");
      return QUERIES[getFunctionName(ref)] ?? [];
    });
    const first = await drive(MODEL, [{ data: toolCall("mcp_late") }], undefined, {}, { cancelWhen: pauseAfterCall });
    expect(first.finalType).toBe("cancelled");
    connectMcp();
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_late"]));
    const replay = await drive(MODEL, [{ data: text("Done.") }], undefined, {}, { initialStepState: first.stepState });
    expect(replay.finalType).toBe("function-resolved");
    expect(mocks.executeMcp).not.toHaveBeenCalled();
    expect((replay.stepState[MCP_ADMISSION_STEP] as { data: unknown }).data).toEqual([]);
  });

  it("refuses integration tools excluded by plan mode without retrying", async () => {
    connectMcp();
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_existing"]));
    const outcome = await drive(MODEL, [{ data: toolCall("mcp_existing") }, { data: text("The plan.") }], undefined, { mode: "plan" });
    expect(outcome.finalType).toBe("function-resolved");
    expect(mocks.executeMcp).not.toHaveBeenCalled();
    expect(toolResult(outcome.inferenceBodies[1] as ChatBody)).toContain("so nothing was done");
    expect((outcome.stepState[MCP_ADMISSION_STEP] as { data: unknown }).data).toEqual([]);
  });

  it("adds no admission step with no connections, even if one is connected later", async () => {
    const first = await drive(MODEL, [{ data: toolCall("mcp_late") }], undefined, {}, { cancelWhen: pauseAfterCall });
    connectMcp();
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_late"]));
    const replay = await drive(MODEL, [{ data: text("Done.") }], undefined, {}, { initialStepState: first.stepState });
    expect(replay.finalType).toBe("function-resolved");
    expect(mocks.executeMcp).not.toHaveBeenCalled();
    expect(mocks.mcp).not.toHaveBeenCalled();
    expect(first.stepState).not.toHaveProperty(MCP_ADMISSION_STEP);
    expect(replay.stepState).not.toHaveProperty(MCP_ADMISSION_STEP);
  });
});

const parallelUnknownCalls = () => {
  const reply = toolCall("missingTool");
  const call = reply.choices[0].message.tool_calls[0];
  reply.choices[0].message.tool_calls = Array.from({ length: MAX_SAME_ERROR }, (_, i) => ({ ...call, id: `call_missing_${i}` }));
  return reply;
};

describe("unknown calls within one reply", () => {
  it("gives a parallel batch of identical unknown calls a recovery turn with tools", async () => {
    const outcome = await drive(MODEL, [{ data: parallelUnknownCalls() }, { data: toolCall("listFiles") }, { data: text("Recovered.") }]);
    expect(outcome.finalType).toBe("function-resolved");
    expect((outcome.inferenceBodies[1] as ChatBody).tool_choice).not.toBe("none");
    expect(mutationArgs("system:updateMessageContent").at(-1)).toMatchObject({ content: "Recovered." });
    expect(mutationArgs("system:updateMessageContent").at(-1)).not.toHaveProperty("stuck");
  });

  it("still stops the same unknown error repeated over the existing turn limit", async () => {
    const outcome = await drive(MODEL, [
      ...Array.from({ length: MAX_SAME_ERROR }, () => ({ data: parallelUnknownCalls() })),
      { data: text("Stopped.") },
    ]);
    expect(outcome.inferenceBodies).toHaveLength(MAX_SAME_ERROR + 1);
    const bodies = outcome.inferenceBodies as ChatBody[];
    expect(bodies.slice(1, MAX_SAME_ERROR).every((body) => body.tool_choice !== "none")).toBe(true);
    expect(bodies.at(-1)?.tool_choice).toBe("none");
    expect(mutationArgs("system:updateMessageContent").at(-1)).toMatchObject({ stuck: { reason: "repeated-error" } });
  });
});

it("bounds an oversized tool name in the next provider request", async () => {
  const name = "x".repeat(65);
  const outcome = await drive(MODEL, [{ data: toolCall(name) }, { data: text("Done.") }]);
  expect(outcome.finalType).toBe("function-resolved");
  const body = outcome.inferenceBodies[1] as ChatBody;
  const [renamed] = body.messages.flatMap((message) => message.tool_calls ?? []).map((call) => call.function.name);
  expect(renamed).toMatch(/^[\w-]{1,64}$/);
  expect(renamed).not.toBe(name);
});

it.each([`custom__${"a".repeat(60)}`, "custom__tool.with.dot"])(
  "runs an admitted MCP tool whose name is over 64 characters or has a dot: %s",
  async (name) => {
    connectMcp();
    mocks.mcp.mockResolvedValue(mcpTools([name]));
    const outcome = await drive(MODEL, [{ data: toolCall(name) }, { data: text("Done.") }]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(mocks.executeMcp).toHaveBeenCalled();
    const body = outcome.inferenceBodies[1] as ChatBody;
    expect(toolNames(body)).toContain(name);
    expect(body.messages.flatMap((message) => message.tool_calls ?? []).map((call) => call.function.name)).toEqual([name]);
    expect(toolResult(body)).not.toContain("so nothing was done");
  },
);

it.each(["functions.readFiles", "x".repeat(65)])("keeps aliases unknown despite executable MCP collisions: %s", async (name) => {
  connectMcp();
  const base = `unknown_${name.replace(/[^\w-]/g, "_")}`.slice(0, 64);
  mocks.mcp.mockResolvedValue(mcpTools([base, `${base.slice(0, 62)}_1`]));
  const outcome = await drive(MODEL, [{ data: toolCall(name) }, { data: text("Done.") }]);
  expect(outcome.finalType).toBe("function-resolved");
  expect(mocks.executeMcp).not.toHaveBeenCalled();
  const body = outcome.inferenceBodies[1] as ChatBody;
  const [renamed] = body.messages.flatMap((message) => message.tool_calls ?? []).map((call) => call.function.name);
  expect(toolNames(body)).not.toContain(renamed);
  expect(renamed).toMatch(/^[\w-]{1,64}$/);
  expect(toolResult(body)).toContain("so nothing was done");
});

const BUDGET_STEP = createHash("sha1").update("get-run-credit-limit").digest("hex");
const legacyBudget = { [BUDGET_STEP]: { id: BUDGET_STEP, data: { version: 1, admission: null, refusal: null } } };

describe("legacy MCP admission", () => {
  it.each([false, true])("freezes empty admission before connections appear (initial lookup fails: %s)", async (fails) => {
    if (fails) mocks.query.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "system:getProjectMcpConnections") throw new Error("MCP offline");
      return QUERIES[getFunctionName(ref)] ?? [];
    });
    const first = await drive(MODEL, [{ data: toolCall("mcp_late") }], undefined, {}, {
      initialStepState: legacyBudget, cancelWhen: pauseAfterCall,
    });
    expect(first.finalType).toBe("cancelled");
    connectMcp();
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_late"]));
    const replay = await drive(MODEL, [{ data: text("Done.") }], undefined, {}, { initialStepState: first.stepState });
    expect(replay.finalType).toBe("function-resolved");
    expect(mocks.executeMcp).not.toHaveBeenCalled();
    expect((replay.stepState[MCP_ADMISSION_STEP] as { data: unknown }).data).toEqual([]);
  });

  it.each([false, true])("retains admission when connections disappear (lookup fails: %s)", async (fails) => {
    connectMcp();
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_existing"]));
    const first = await drive(MODEL, [{ data: toolCall("mcp_existing") }], undefined, {}, {
      initialStepState: legacyBudget, cancelWhen: pauseAfterCall,
    });
    expect(first.finalType).toBe("cancelled");
    mocks.query.mockImplementation(async (ref) => {
      if (fails && getFunctionName(ref) === "system:getProjectMcpConnections") throw new Error("MCP offline");
      return QUERIES[getFunctionName(ref)] ?? [];
    });
    const replay = await drive(MODEL, [{ data: text("Done.") }], undefined, {}, { initialStepState: first.stepState });
    expect(replay).toMatchObject({ finalType: "function-rejected", retriable: true });
    expect(replay.inferenceBodies).toEqual([]);
  });
});

const serviceBuild = (partial: boolean) => {
  const services = [
    { label: "Existing service (read-only)", toolNames: partial ? ["mcp_existing", "mcp_extra"] : ["mcp_existing"] },
    { label: "Late service (read-write)", toolNames: ["mcp_late"] },
  ];
  return {
    ...mcpTools(services.flatMap((service) => service.toolNames)), connectedServices: services,
    connectedSummaries: services.map(({ label, toolNames }) => `${label}: ${toolNames.join(", ")}`),
  };
};
const promptText = (body: unknown) => String((body as ChatBody).messages[0].content);
/** The whole integrations section, so an extra line at its end is seen too. */
const integrationsSection = (body: unknown) =>
  promptText(body).match(/\n\n## Connected integrations[\s\S]*?(?=\n\n## |$)/)?.[0];

describe("admitted MCP prompt summaries", () => {
  it.each([false, true])("advertises only admitted tools and warns about exclusions (partial: %s)", async (partial) => {
    connectMcp();
    mocks.mcp.mockResolvedValue(mcpTools(["mcp_existing"]));
    const first = await drive(MODEL, [{ data: toolCall("missingTool") }], undefined, {}, { cancelWhen: pauseAfterCall });
    mocks.mcp.mockResolvedValue(serviceBuild(partial));
    const replay = await drive(MODEL, [{ data: text("Done.") }], undefined, {}, { initialStepState: first.stepState });
    expect(replay.finalType).toBe("function-resolved");
    const prompt = promptText(replay.inferenceBodies[0]);
    expect(prompt).toContain("- Existing service (read-only): mcp_existing\n");
    expect(prompt).not.toContain("- Late service (read-write): mcp_late");
    expect(prompt).not.toContain("mcp_extra");
    expect(prompt).toContain("- Late service (read-write): 1 tool(s) were not loaded when this run started");
    expect(prompt.includes("- Existing service (read-only): 1 tool(s) were not loaded")).toBe(partial);
  });

  it.each(["build", "plan"])("keeps the exact original integration prompt when nothing was left out (%s mode)", async (mode) => {
    connectMcp();
    const built = { ...serviceBuild(true), warnings: ["Other service: could not list tools."] };
    // A fresh array each time: the run appends its own warnings.
    mocks.mcp.mockImplementation(async () => ({ ...built, warnings: [...built.warnings] }));
    const outcome = await drive(MODEL, [{ data: toolCall("listFiles") }, { data: text("Done.") }], undefined, { mode });
    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(2);
    for (const body of outcome.inferenceBodies) {
      expect(integrationsSection(body)).toBe(buildIntegrationsPromptSection(built.connectedSummaries, built.warnings));
    }
  });
});
