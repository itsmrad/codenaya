/** Which runs get the createImage tool, in the real `processMessage` function. */

import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});

import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { drive, text } from "./process-message.driver";

let imagesPerRun: () => number;
const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: DEFAULT_CONVERSATION_TITLE }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => [],
  "system:getProjectSkills": () => [],
  "aiProviders:getImagesPerRun": () => imagesPerRun(),
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockResolvedValue(null);
});

/** The createImage tool as the model sees it, on a platform model. */
const offered = async (extra = {}) => {
  const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: text("Done.") }], "Add a hero", extra);
  expect(outcome.finalType).toBe("function-resolved");
  const { tools = [] } = (outcome.inferenceBodies as { tools?: { function: { name: string; description: string } }[] }[]).find((body) => body.tools)!;
  return tools.find((tool) => tool.function.name === "createImage")?.function;
};

it("offers pictures, with the limit, when the owner allows them on a key", async () => {
  imagesPerRun = () => 3;
  expect((await offered())?.description).toContain("at most 3 in this run");
});

it.each<[string, () => number, object?]>([
  ["no key allows them", () => 0],
  ["the limit can't be read", () => { throw new Error("down"); }],
  ["the run is in plan mode", () => 3, { mode: "plan" }],
])("offers none when %s", async (_, limit, extra) => {
  imagesPerRun = limit;
  expect(await offered(extra)).toBeUndefined();
});
