/** What the person means, read by the small model before a first build: who gets it, who pays, and that it reaches everyone who builds. */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), catalog: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog), mutation: withEntitlement(mocks.mutation) } };
});

import { PROOF_SYSTEM_PROMPT } from "./lib/proof-points";
import { drive, text, toolCall } from "./process-message.driver";
import { VITE_REACT_STARTER } from "./vite-starter";

const model = (id: string, usdPerMTok: number) => ({
  id, name: id, vendor: "x", provider: "openrouter", providerModelId: id, vision: false, tools: "reported",
  pricing: { mode: "blended", usdPerMTok }, access: "everyone", hidden: false,
});
const MODEL = { modelId: "x-ai/grok-4.7" };
const REQUEST = "something for my bees, honey yellow but gentle";
const READING = {
  language: "English", feel: "For a beekeeper at the hive: calm and quick", wants: ["a page per hive", "write down the honey"],
  kit: "big-buttons", colours: { main: "#F2C14E", strength: "soft" }, touches: ["a bee that sleeps in winter"], avoid: ["tiny text"],
};
const answer = (more: object = {}) => ({ data: { ...text(JSON.stringify({ ...READING, ...more })), usage: { prompt_tokens: 1_000, completion_tokens: 1_000 } } });
const BUILT = [{ data: text("Built it.") }];

let project: Record<string, unknown>;
let files: unknown[];
const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: "Bees" }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => project,
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => files,
  "files:getBuildFiles": () => files,
  "system:getProjectSkills": () => [],
  "swarm:getSwarmSettings": () => ({ enabled: true, platformMaxDepth: 1 }),
};
const calls = (name: string) => mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);
/** What the coding agent was sent. */
const coder = (bodies: unknown[]) => JSON.stringify((bodies as { tools?: unknown }[]).find(({ tools }) => tools));
const kitOf = (sent: string) => sent.match(/<design_kit name=\\"([\w-]+)/)?.[1];

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.stubEnv("E2B_API_KEY", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  project = { ownerId: "user_1" };
  files = VITE_REACT_STARTER.map(({ path }) => ({ _id: `id:${path}`, name: path, type: "file" }));
  mocks.catalog.mockReturnValue({ models: [model("x-ai/grok-4.7", 10), model("mini", 1)], defaultModelId: "x-ai/grok-4.7", utilityModelId: "mini" });
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockImplementation(async (ref) => (getFunctionName(ref) === "proofPoints:start" ? true : null));
});

describe("processMessage reads the person", () => {
  it("asks the small model, charges its price and gives the agent all of it with the fitting kit", async () => {
    const { readings, inferenceBodies } = await drive(MODEL, BUILT, REQUEST, {}, { reading: answer() });
    expect(readings).toHaveLength(1);
    expect(JSON.stringify(readings[0])).toContain('"mini"');
    expect(JSON.stringify(readings[0])).toContain(REQUEST);
    const sent = coder(inferenceBodies);
    expect(kitOf(sent)).toBe("big-buttons");
    for (const words of ["calm and quick", "1. a page per hive", "2. write down the honey", "a bee that sleeps in winter", "tiny text"]) expect(sent).toContain(words);
    // The colour is in the kit's tokens, and nowhere a second time in other words.
    expect(sent).toContain("These are the colours I asked for, soft on the eyes");
    expect(sent).not.toContain("Their colour:");
    // 2k tokens at $1.
    expect(calls("credits:recordRunUsage")[0].costUsd).toBeCloseTo(0.002);
  });

  it.each([
    ["the call fails", { error: { name: "Error", message: "AI request failed with status 500" } }],
    ["the answer is no reading", { data: text("What a lovely idea!") }],
  ])("builds as before, with the kit the words pick, when %s", async (_, reading) => {
    const { inferenceBodies, finalType } = await drive(MODEL, BUILT, "professional clinic app", {}, { reading });
    expect(finalType).toBe("function-resolved");
    const sent = coder(inferenceBodies);
    expect(kitOf(sent)).toBe("warm-dashboard");
    expect(sent).not.toContain("<the_user>");
  });

  it("keeps the kit the user picked, and takes none when none fits", async () => {
    const kit = async (reading: ReturnType<typeof answer>) => kitOf(coder((await drive(MODEL, BUILT, "professional clinic app", {}, { reading })).inferenceBodies));
    expect(await kit(answer({ kit: null }))).toBeUndefined();
    project = { ownerId: "user_1", designKit: "arcade" };
    expect(await kit(answer())).toBe("arcade");
  });

  it("takes a colour of the reading over the words, also when it says that none is wished for, and names it itself without a kit", async () => {
    const sent = async (reading?: ReturnType<typeof answer>) => coder((await drive(MODEL, BUILT, "a pink page for my clinic", {}, reading && { reading })).inferenceBodies);
    expect(await sent()).toContain("These are the colours I asked for");
    expect(await sent(answer({ colours: null }))).not.toContain("These are the colours I asked for");
    expect(await sent(answer({ kit: null }))).toContain("Their colour: #F2C14E, soft");
  });

  it("leaves the look to a saved theme, but passes the wishes on", async () => {
    project = { ownerId: "user_1", theme: { primary: "#112233", accent: "#445566", font: "Inter", radius: "md", mode: "light" } };
    const sent = coder((await drive(MODEL, BUILT, REQUEST, {}, { reading: answer() })).inferenceBodies);
    expect(kitOf(sent)).toBeUndefined();
    expect(sent).toContain("1. a page per hive");
    expect(sent).not.toContain("#F2C14E");
  });

  it("reads nothing for a plan or for an app that exists", async () => {
    expect((await drive(MODEL, BUILT, REQUEST, { mode: "plan" }, { reading: answer() })).readings).toEqual([]);
    files = [...files, { _id: "page", name: "hives.tsx", type: "file" }];
    const { readings, inferenceBodies } = await drive(MODEL, BUILT, REQUEST, {}, { reading: answer() });
    expect(readings).toEqual([]);
    expect(coder(inferenceBodies)).not.toContain("<the_user>");
  });

  it("gives a swarm's helpers the feeling, the colour and what to avoid", async () => {
    mocks.mutation.mockImplementation(async (ref, args) => getFunctionName(ref) === "agentTasks:createTasks"
      ? args.tasks.map((_: unknown, index: number) => `task_${index}`) : null);
    const { invocations } = await drive(MODEL, [
      { data: toolCall("delegateTasks", { design: "warm", tasks: [
        { id: "a", title: "Hives", brief: "Build the hive page", ownedPaths: ["src/pages/hives/"] },
        { id: "b", title: "Honey", brief: "Build the honey page", ownedPaths: ["src/pages/honey/"] },
      ] }) }, ...BUILT,
    ], "Build a beekeeping site with home, hives, honey and contact pages", { mode: "swarm", ownerId: "user_1" }, {
      reading: answer(), invokeResults: [1, 2].map(() => ({ status: "done", summary: "Done", writtenPaths: [] })),
    });
    expect(invocations).toHaveLength(2);
    for (const invocation of invocations) for (const words of ["calm and quick", "The tokens below already hold the colours", "tiny text"]) expect(JSON.stringify(invocation)).toContain(words);
  });

  it("writes the points to prove from the wishes, so the request is read once", async () => {
    project = { ownerId: "user_1", proof: true };
    const { inferenceBodies } = await drive(MODEL, [{ data: text("- Every hive has a page") }, ...BUILT], REQUEST, {}, { reading: answer() });
    const writer = JSON.stringify(inferenceBodies[0]);
    expect(writer).toContain(JSON.stringify(PROOF_SYSTEM_PROMPT).slice(1, 80));
    expect(writer).toContain("- a page per hive");
    expect(writer).not.toContain(REQUEST);
  });
});
