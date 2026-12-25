import { getFunctionName } from "convex/server";
import { type MockInstance, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), catalog: vi.fn(), entitlement: vi.fn(), reply: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: {
    query: withEnvPlatform(mocks.query, mocks.catalog),
    mutation: withEntitlement(mocks.mutation, undefined, mocks.entitlement, mocks.reply),
  } };
});

import { DESIGN_KITS, kitTheme, pickDesignKit } from "@/features/conversations/design-kits";
import { TITLE_EVENT } from "@/features/conversations/inngest/generate-title";
import { type Inference, drive, text, toolCall } from "@/features/conversations/inngest/process-message.driver";
import { generateSketch } from "./generate-sketch";

const model = (id: string, input: number, output: number, extra: object = {}) => ({
  id, name: id, vendor: "x", provider: "openrouter", providerModelId: id, vision: false, tools: "reported",
  pricing: { mode: "split", inputUsdPerMTok: input, outputUsdPerMTok: output }, access: "everyone", hidden: false, ...extra,
});
const MINI = "anthropic/claude-haiku-5.5";
const catalog = (mini: object = model(MINI, 0.1, 0.5)) => ({
  models: [model("big", 4, 20), model("promo", 4, 20, { access: "promo_unlimited" }), mini], defaultModelId: "big", utilityModelId: MINI,
});
const SKETCH = {
  name: "Leaf", layout: "list", font: "sans", background: "#ffffff", surface: "#f4f4f4", text: "#111111", accent: "#0a7a4b",
  menu: ["Plants"], headline: "Water on time", intro: "Your plants, in one place.", action: "Add plant",
  sections: [{ title: "Today", items: [{ title: "Fern", text: "Water now" }] }],
};
const answer = (body: object): Inference => ({ data: { ...body, usage: { prompt_tokens: 1_000, completion_tokens: 800 } } });
/** A look no kit has, so the model's own colours stay. */
const REQUEST = "A minimalist plant watering app for my grandmother Zelda";

let log: MockInstance;
const run = (inferences: Inference[] = [answer(toolCall("drawSketch", SKETCH))], choice: Record<string, unknown> = { modelId: "big" }, request = REQUEST) =>
  drive(choice, inferences, undefined, { request }, { fn: generateSketch, eventName: TITLE_EVENT });
const sent = (name: string) => mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("GENESIS_ENABLED", "true");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform-fake");
  log = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.query.mockImplementation(async (ref) => ({
    "system:getProjectById": { ownerId: "user_1" },
    "modelSpend:getForServer": { user: null, total: { periodStartsAt: 0, spentUsd: 5 } },
  } as Record<string, unknown>)[getFunctionName(ref)]);
  mocks.mutation.mockImplementation(async (ref) => (getFunctionName(ref) === "sketches:reserve" ? true : null));
  mocks.catalog.mockReturnValue(catalog());
  mocks.reply.mockReturnValue({ status: "processing" });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("generateSketch", () => {
  it("asks the utility model once, with thinking off and a capped answer, and stores the sketch with its cost", async () => {
    const { inferenceBodies } = await run();
    expect(inferenceBodies).toHaveLength(1);
    expect(inferenceBodies[0]).toMatchObject({ model: MINI, max_tokens: 1_500, reasoning: { enabled: false }, tool_choice: { function: { name: "drawSketch" } } });
    expect(sent("sketches:finish")).toEqual([{
      internalKey: "ik", projectId: "p1", modelId: MINI, inputTokens: 1_000, outputTokens: 800, costUsd: 0.0005, content: SKETCH,
    }]);
    // Never on the run's bill.
    expect(sent("credits:recordRunUsage")).toEqual([]);
  });

  it.each([
    ["the switch is unset", () => vi.stubEnv("GENESIS_ENABLED", "")],
    ["the switch says anything but true", () => vi.stubEnv("GENESIS_ENABLED", "1")],
    ["the utility model has no price", () => mocks.catalog.mockReturnValue(catalog(model(MINI, 0, 0, { pricing: undefined })))],
    ["its price is too high", () => mocks.catalog.mockReturnValue(catalog(model(MINI, 1, 5)))],
    ["the admin took it out of the catalog", () => mocks.catalog.mockReturnValue({ ...catalog(), utilityModelId: "gone" })],
    ["no catalog was saved, so nothing has a price", () => mocks.catalog.mockReturnValue(null)],
    ["it reached the admin's spend limit", () => mocks.catalog.mockReturnValue(catalog(model(MINI, 0.1, 0.5, { spendLimit: { totalUsd: 5, resets: "never" } })))],
    ["its provider has no key", () => vi.stubEnv("OPENROUTER_API_KEY", "")],
    ["the project gets none", () => mocks.mutation.mockResolvedValue(false)],
    ["the account may not use the platform's models", () => mocks.entitlement.mockReturnValue({ platformAllowed: false, reason: "held" })],
    ["the run was stopped", () => mocks.reply.mockReturnValue({ status: "cancelled" })],
  ])("asks no model when %s", async (_, change) => {
    change();
    expect((await run()).inferenceBodies).toEqual([]);
    expect(sent("sketches:finish")).toEqual([]);
  });

  it("takes the colours and face of the design the app will be built in", async () => {
    const colors = () => {
      const { background, accent, font } = sent("sketches:finish").at(-1).content;
      return [background, accent, font];
    };
    const request = "A plant watering app";
    await run(undefined, undefined, request);
    const picked = kitTheme(DESIGN_KITS[pickDesignKit(request, "p1")!], "p1").light;
    expect(colors()).toEqual([picked[0], picked[4], expect.any(String)]);

    mocks.query.mockResolvedValue({ ownerId: "user_1", designKit: "quiet-page" });
    await run(undefined, undefined, request);
    const chosen = kitTheme(DESIGN_KITS["quiet-page"], "p1").light;
    expect(colors()).toEqual([chosen[0], chosen[4], "serif"]);
  });

  it("leaves runs on the user's own key and promo runs alone", async () => {
    expect((await run(undefined, { modelId: "m", keyId: "key_1" })).inferenceBodies).toEqual([]);
    expect((await run(undefined, { modelId: "promo" })).inferenceBodies).toEqual([]);
  });

  it("counts an answer that is no sketch, without a second try", async () => {
    for (const bad of [text("Here is your sketch!"), toolCall("drawSketch", { ...SKETCH, accent: "red;}" })]) {
      mocks.mutation.mockClear();
      const { inferenceBodies } = await run([answer(bad)]);
      expect(inferenceBodies).toHaveLength(1);
      expect(sent("sketches:finish")).toEqual([expect.objectContaining({ costUsd: 0.0005 })]);
      expect(sent("sketches:finish")[0]).not.toHaveProperty("content");
    }
  });

  it("ends quietly when the provider fails, and never logs the request", async () => {
    await run([{ error: { name: "Error", message: `bad request: ${REQUEST}` } }]);
    expect(sent("sketches:finish")).toEqual([]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("Zelda");
  });

  it("sends only the start of a long request", async () => {
    const { inferenceBodies } = await run(undefined, undefined, `${"a".repeat(4_000)}THE-END`);
    expect(JSON.stringify(inferenceBodies)).not.toContain("THE-END");
  });
});
