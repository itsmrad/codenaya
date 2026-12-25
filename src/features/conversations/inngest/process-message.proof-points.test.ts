/** What a run has to prove (#348): one small-model call before the coding agent, only when the project asks for it. */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), catalog: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog), mutation: withEntitlement(mocks.mutation) } };
});

import { PROOF_SYSTEM_PROMPT } from "./lib/proof-points";
import { drive, text, toolCall } from "./process-message.driver";
import { TODO_PROMPT } from "./tools/update-todos";

const model = (id: string, usdPerMTok: number) => ({
  id, name: id, vendor: "x", provider: "openrouter", providerModelId: id, vision: false, tools: "reported",
  pricing: { mode: "blended", usdPerMTok }, access: "everyone", hidden: false,
});
const MODEL = { modelId: "x-ai/grok-4.7" };
const withUsage = (content: string) => ({ ...text(content), usage: { prompt_tokens: 1_000, completion_tokens: 1_000 } });

let project: Record<string, unknown>;
const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: "Bookings" }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => project,
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => [],
  "system:getProjectSkills": () => [],
};

const calls = (name: string) => mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  project = { ownerId: "user_1", proof: true };
  mocks.catalog.mockReturnValue({ models: [model("x-ai/grok-4.7", 10), model("mini", 1)], defaultModelId: "x-ai/grok-4.7", utilityModelId: "mini" });
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockImplementation(async (ref) => (getFunctionName(ref) === "proofPoints:start" ? true : null));
});

describe("processMessage proof points", () => {
  it("makes no extra call, and keeps the checklist, in a project that did not ask for it", async () => {
    project = { ownerId: "user_1" };
    const { inferenceBodies } = await drive(MODEL, [{ data: text("Built it.") }], "Add a booking form");
    expect(inferenceBodies).toHaveLength(1);
    expect(JSON.stringify(inferenceBodies)).toContain(JSON.stringify(TODO_PROMPT).slice(5, 80));
    expect(calls("proofPoints:start")).toEqual([]);
  });

  it("takes the points from the request with the small model, charges its price and gives them to the agent", async () => {
    const { inferenceBodies, finalType } = await drive(MODEL, [
      { data: withUsage("- The form asks for a name\n- Sending it shows a thank you") }, { data: withUsage("Built it.") },
    ], "Add a booking form");
    expect(finalType).toBe("function-resolved");
    const [writer, coder] = inferenceBodies.map((body) => JSON.stringify(body));
    expect(writer).toContain(JSON.stringify(PROOF_SYSTEM_PROMPT).slice(1, 80));
    expect(writer).toContain('"mini"');
    expect(coder).toContain("2. Sending it shows a thank you");
    // One list on the card, so the agent has no checklist.
    expect(coder).not.toContain("updateTodos");
    expect(calls("proofPoints:start")).toEqual([
      { internalKey: "ik", messageId: "m1", texts: ["The form asks for a name", "Sending it shows a thank you"] },
    ]);
    // 2k tokens at $1, then 2k more at $10.
    const costs = calls("credits:recordRunUsage").map(({ costUsd }) => costUsd);
    expect(costs[0]).toBeCloseTo(0.002);
    expect(costs.at(-1)).toBeCloseTo(0.022);
  });

  it.each([
    ["the request asks for nothing to see", { data: text("NONE") }],
    ["the small model fails", { error: { name: "Error", message: "AI request failed with status 500" } }],
  ])("runs as usual when %s", async (_, first) => {
    const { inferenceBodies, finalType } = await drive(MODEL, [first, { data: text("Built it.") }], "Why is it blue?");
    expect(finalType).toBe("function-resolved");
    expect(JSON.stringify(inferenceBodies.at(-1))).toContain("updateTodos");
    expect(calls("proofPoints:start")).toEqual([]);
  });

  const write = { data: toolCall("createFiles", { parentId: "", files: [{ name: "a.ts", content: "export {};" }] }) };
  /** The reply of a run that ends on "All done!", when its one point stands as `status`. */
  const replyWith = async (status: string, turns: Array<{ data: unknown }>, created: unknown = [{ name: "a.ts", fileId: "f1" }]) => {
    mocks.query.mockImplementation(async (ref) => getFunctionName(ref) === "proofPoints:standing"
      ? [{ text: "It shows a form", status }] : QUERIES[getFunctionName(ref)]?.());
    mocks.mutation.mockImplementation(async (ref) => {
      const name = getFunctionName(ref);
      return name === "proofPoints:start" ? true : name === "system:createFiles" ? created : null;
    });
    await drive(MODEL, [{ data: text("- It shows a form") }, ...turns, { data: text("All done!") }], "Add a form");
    return calls("system:updateMessageContent").at(-1).content as string;
  };

  it.each([
    ["files were written", [write], undefined],
    ["a write failed halfway", [write], null],
    ["nothing was written, only checked", [], undefined],
  ])("adds the failed points to the reply, whatever the model says, when %s", async (_, turns, created) => {
    const reply = await replyWith("failed", turns, created);
    expect(reply).toContain("All done!");
    expect(reply).toContain("1 of 1 points failed");
    // Beside the note on the build, not in its place.
    expect(reply.includes("**Build check:**")).toBe(turns.length > 0);
  });

  it("says that nothing was checked after a change, but not under a mere answer", async () => {
    expect(await replyWith("unchecked", [write])).toContain("0 of 1 points verified");
    expect(await replyWith("unchecked", [])).toBe("All done!");
  });

  it("has none in plan mode", async () => {
    const { inferenceBodies } = await drive(MODEL, [{ data: text("A plan.") }], "Add a form", { mode: "plan" });
    expect(inferenceBodies).toHaveLength(1);
  });
});
