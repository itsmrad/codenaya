/** Which runs get the tellMeWhen tool, and what a call does, in the real `processMessage` function. */

import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});

import { inngest } from "@/inngest/client";

import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { drive, text, toolCall } from "./process-message.driver";

const LINKED = { publish: false, githubChecks: true, bots: [] as string[] };
let kinds: () => unknown;
let start: unknown;
const send = vi.spyOn(inngest, "send");
const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: DEFAULT_CONVERSATION_TITLE }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => [],
  "system:getProjectSkills": () => [],
  "chatWaits:kinds": () => kinds(),
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  kinds = () => LINKED;
  start = { waitId: "w1", until: 1, waitsFor: "GitHub's checks of alice/app, commit aaaaaaa" };
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockImplementation(async (ref) => (getFunctionName(ref) === "chatWaits:start" ? start : null));
  send.mockResolvedValue({ ids: ["e1"] });
});

const offered = async (extra = {}) => {
  const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: text("Done.") }], "Tell me when the checks are done", extra);
  expect(outcome.finalType).toBe("function-resolved");
  const { tools = [] } = (outcome.inferenceBodies as { tools?: { function: { name: string; description: string } }[] }[]).find((body) => body.tools)!;
  return tools.find((tool) => tool.function.name === "tellMeWhen")?.function;
};

it("offers only what the project has", async () => {
  const description = (await offered())!.description;
  expect(description).toContain("github_checks");
  expect(description).not.toContain("- publish");
  expect(description).not.toContain("- bot_event");
});

it.each<[string, () => unknown, object?]>([
  ["there is nothing to wait for", () => ({ publish: false, githubChecks: false, bots: [] })],
  ["it can't be read", () => { throw new Error("down"); }],
  ["the run is in plan mode", () => LINKED, { mode: "plan" }],
])("offers nothing when %s", async (_, answer, extra) => {
  kinds = answer;
  expect(await offered(extra)).toBeUndefined();
});

/** Where the agent's call ended up, and what the model read back. */
const call = async (args: Record<string, unknown>) => {
  const { inferenceBodies } = await drive(
    { modelId: "x-ai/grok-4.7" }, [{ data: toolCall("tellMeWhen", args) }, { data: text("I'll tell you.") }], "Tell me when the checks are done",
  );
  return JSON.stringify(inferenceBodies);
};
const waitsSent = () => send.mock.calls.map(([event]) => event).filter((event) => (event as { name: string }).name === "chat/wait-started");

it("starts one wait and tells the model to finish", async () => {
  expect(await call({ what: "github_checks", bot: "", minutes: 60 })).toContain("for at most 60 minutes");
  expect(waitsSent()).toEqual([{ name: "chat/wait-started", id: "chat-wait-w1", data: { waitId: "w1" } }]);
});

it("tells the model why it can't wait", async () => {
  start = { refused: "This project isn't linked to a GitHub repository." };
  expect(await call({ what: "github_checks", bot: "", minutes: 60 })).toContain("isn't linked to a GitHub repository");
  expect(waitsSent()).toEqual([]);
});
