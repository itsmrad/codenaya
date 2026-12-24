/** What a lead chat's run may do, and what its tools do, in the real `processMessage` function. */

import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});

import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { drive, text, toolCall } from "./process-message.driver";


let conversation: object;
let starts: { title: string }[];
const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => conversation,
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => [],
  "system:getProjectSkills": () => [],
  "leadChats:forAgent": () => ({ left: 1, creditsLeft: 20, chats: [{ title: "Page", state: "Working", reply: "" }] }),
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  conversation = { title: DEFAULT_CONVERSATION_TITLE, lead: { maxChats: 2, started: 0, maxCredits: 20, creditsUsed: 0 } };
  starts = [];
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockImplementation(async (ref, args) => {
    if (getFunctionName(ref) !== "leadChats:startChat") return null;
    starts.push(args);
    return starts.length > 2 ? { refused: "All of them are started." } : { conversationId: `c${starts.length}`, left: 2 - starts.length };
  });
});

const run = async (inferences: Parameters<typeof drive>[1], extra = {}) => {
  const outcome = await drive({ modelId: "x-ai/grok-4.7" }, inferences, "Build a shop", extra);
  expect(outcome.finalType).toBe("function-resolved");
  const bodies = outcome.inferenceBodies as { tools?: { function: { name: string } }[] }[];
  return { tools: bodies.find((body) => body.tools)!.tools!.map((tool) => tool.function.name), read: JSON.stringify(bodies) };
};
const done = { data: text("Done.") };

it.each([{}, { mode: "swarm" }])("a lead only reads and starts chats, whatever the event asks for: %j", async (extra) => {
  const { tools, read } = await run([done], extra);
  expect(tools).toEqual(expect.arrayContaining(["startChats", "readChats", "readFiles"]));
  expect(tools).not.toEqual(expect.arrayContaining(["writeFiles"]));
  expect(tools.filter((name) => /write|edit|update|create|delete|rename|delegate|env/i.test(name))).toEqual([]);
  expect(read).toContain("## Lead chat");
});

it.each([{}, { mode: "plan" }])("an ordinary chat can't start others: %j", async (extra) => {
  conversation = { title: DEFAULT_CONVERSATION_TITLE };
  const { tools, read } = await run([done], extra);
  expect(tools).not.toContain("startChats");
  expect(tools).not.toContain("readChats");
  expect(read).not.toContain("## Lead chat");
});

it("starts the chats in order and says which were refused", async () => {
  const chats = ["Page", "Form", "Mail"].map((title) => ({ title, task: `Build the ${title}` }));
  const { read } = await run([{ data: toolCall("startChats", { chats }) }, done]);
  expect(starts.map(({ title }) => title)).toEqual(["Page", "Form", "Mail"]);
  expect(starts[0]).toMatchObject({ messageId: "m1", task: "Build the Page" });
  expect(read).toContain("was not started. All of them are started.");
});

it("reads how its chats are doing, and refuses a call without chats", async () => {
  expect((await run([{ data: toolCall("readChats", {}) }, done])).read).toContain("Working");
  expect((await run([{ data: toolCall("startChats", { chats: [] }) }, done])).read).toContain("Error: chats");
  expect(starts).toEqual([]);
});

it("answers a question beside the lead's run without the tools that start chats", async () => {
  QUERIES["system:getRecentMessages"] = () => [{ _id: "m1", role: "assistant", content: "", status: "processing", aside: true }];
  try {
    const { tools, read } = await run([done], { mode: "plan" });
    expect(tools).not.toContain("startChats");
    expect(read).not.toContain("## Lead chat");
  } finally {
    QUERIES["system:getRecentMessages"] = () => [];
  }
});
