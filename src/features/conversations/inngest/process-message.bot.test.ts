/**
 * Bot policy (ADR 0017) in a real `processMessage` run: a user's run is the
 * same as before bots, and a bot's run gets only what its owner picked.
 */

import { createTool } from "@inngest/agent-kit";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), buildMcp: vi.fn(), repairBuild: vi.fn(), openProviderKey: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { PRICED_CATALOG, withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, () => PRICED_CATALOG), mutation: withEntitlement(mocks.mutation) } };
});
vi.mock("@/features/integrations/server/mcp/build-agent-tools", async (original) => ({
  ...(await original<object>()),
  buildMcpAgentTools: mocks.buildMcp,
}));
vi.mock("@/features/ai-providers/server/sealed-key", () => ({ openProviderKey: mocks.openProviderKey }));
vi.mock("@/features/ai-providers/server/test-connection", async (original) => ({
  ...(await original<object>()), testConnection: async () => ({ ok: true }), isOutOfCredit: async () => false,
}));
vi.mock("./build-repair", async (original) => ({ ...(await original<object>()), repairBuild: mocks.repairBuild }));

import { TODO_PROMPT } from "./tools/update-todos";
import { BOT_ADMISSION } from "@/features/ai-providers/server/active-platform.mock";
import { buildIntegrationsPromptSection } from "@/features/integrations/server/mcp/build-agent-tools";
import { buildProjectInstructionsSection } from "@/features/projects/instructions";
import { buildSkillsPromptSection, buildSupabaseHintSection } from "@/features/skills/server/prompt";

import { MAX_SAME_ERROR } from "../agent-steps";
import { refusedRunReply } from "../failed-run-reply";
import { CODING_AGENT_SYSTEM_PROMPT, envVarsPromptSection } from "./constants";
import { drive, text, toolCall } from "./process-message.driver";
import { buildProjectTreePromptSection } from "./tools/paths";

const skill = (name: string) => ({
  key: `user:${name}`, name, description: `Use for ${name}`, body: `# ${name}`,
  source: "user" as const, scope: "project" as const, enabled: true, updatedAt: 1,
});
const link = (id: string) => ({ link: { _id: id }, connection: { _id: `uc_${id}`, authMode: "api_key" } });
const FILES = [{ _id: "f1", name: "notes.md", type: "file" }];

const POLICY = {
  name: "Tidy", instructions: "Tidy up the code",
  toolNames: ["listFiles", "readFiles"], skillKeys: ["user:seo"], connectionIds: ["pc1"],
  reservedCredits: 5,
};
const MODEL = { modelId: "x-ai/grok-4.7" };
let admission: object;
let conversation: Record<string, unknown>;
let bot: unknown;
let running: boolean;
const answerMutation = async (ref: Parameters<typeof getFunctionName>[0]): Promise<unknown> =>
  ({
    "botRuns:admitModelCall": running,
    "credits:claimExecution": admission,
  } as Record<string, unknown>)[getFunctionName(ref)] ?? null;

const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => conversation,
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1", instructions: "Keep it green." }),
  "system:getProjectMcpConnections": () => [link("pc1"), link("pc2")],
  "system:getEnvVarsForSandbox": () => [{ key: "API_URL" }],
  "system:getProjectFiles": () => FILES,
  "system:getProjectSkills": () => [skill("seo"), skill("ads")],
  "botPolicy:getForRun": () => bot,
};

interface ChatBody { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> }
const request = (outcome: { inferenceBodies: unknown[] }) => (outcome.inferenceBodies as ChatBody[])[0];
const toolNames = (body: ChatBody) => (body.tools ?? []).map((tool) => tool.function.name);
const system = (body: ChatBody) => String(body.messages[0].content);
const called = (fn: typeof mocks.query) => fn.mock.calls.map(([ref]) => getFunctionName(ref));
const replies = () =>
  mocks.mutation.mock.calls
    .filter(([ref]) => getFunctionName(ref) === "system:updateMessageContent")
    .map(([, args]) => args as { content: string; outcome?: string; stoppedByLimit?: true });

const DONE = { data: text("Done.") };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  conversation = { title: "Existing chat" };
  bot = undefined;
  running = true;
  admission = BOT_ADMISSION;
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockImplementation(answerMutation);
  mocks.buildMcp.mockImplementation(async ({ entries }: { entries: unknown[] }) => ({
    tools: entries.length ? [createTool({ name: "supabase__list_tables", description: "List", handler: async () => "none" })] : [],
    connectedSummaries: entries.length ? ["Supabase (read-only): supabase__list_tables"] : [],
    warnings: [], baselinesToRecord: [], reauthConnectionIds: [],
  }));
});

const startBot = (change: Partial<typeof POLICY> = {}) => {
  conversation = { title: "Tidy", botId: "bot1" };
  bot = { allowed: true, policy: { ...POLICY, ...change } };
};

describe("a bot in a supervised project", () => {
  it("keeps to its own policy: nobody is there to ask", async () => {
    startBot({ toolNames: ["listFiles", "writeFiles"] });
    mocks.query.mockImplementation(async (ref) => getFunctionName(ref) === "system:getProjectById"
      ? { ownerId: "user_1", askBefore: "changes" } : QUERIES[getFunctionName(ref)]?.());
    const outcome = await drive(MODEL, [{ data: toolCall("writeFiles", { files: [{ path: "../x", content: "" }] }) }, DONE], "Tidy up");

    expect(outcome.finalType).toBe("function-resolved");
    expect(system(request(outcome))).not.toContain("## Supervision");
    expect(called(mocks.mutation)).not.toContain("runQuestions:create");
  });
});

describe("a run without a policy", () => {
  it("gets the same tools, system prompt and request as before bots", async () => {
    const outcome = await drive(MODEL, [DONE], "List my files");
    const body = request(outcome);

    expect(toolNames(body)).toEqual([
      "listFiles", "readFiles", "searchFiles", "writeFiles", "updateFile", "editFile", "createFiles", "createFolder",
      "scaffoldViteApp", "renameFile", "deleteFiles", "checkBuild", "trySetup", "scrapeUrls", "setEnvVarFromRef", "requestEnvVar", "loadSkill",
      "supabase__list_tables", "updateTodos",
    ]);
    const skills = [skill("seo"), skill("ads")];
    expect(system(body)).toBe([
      CODING_AGENT_SYSTEM_PROMPT,
      buildProjectInstructionsSection("Keep it green."),
      buildSkillsPromptSection(skills),
      buildSupabaseHintSection(skills),
      buildIntegrationsPromptSection(["Supabase (read-only): supabase__list_tables"], []),
      envVarsPromptSection(["API_URL"], true),
      buildProjectTreePromptSection(FILES as never),
      TODO_PROMPT,
    ].join(""));
    expect(String(body.messages.at(-1)!.content)).toMatch(/^List my files/);
    expect([...called(mocks.query), ...called(mocks.mutation)].filter((name) => /^bot|claimExecution/.test(name))).toEqual([]);
    expect(mocks.buildMcp).toHaveBeenCalledWith(expect.objectContaining({ entries: [link("pc1"), link("pc2")] }));
  });
});

describe("a bot's run", () => {
  it("gets only the picked tools, skills and connections, and its instructions", async () => {
    startBot();
    const body = request(await drive(MODEL, [DONE], ""));

    expect(toolNames(body)).toEqual(["listFiles", "readFiles", "loadSkill", "supabase__list_tables"]);
    expect(system(body)).toContain("<bot_instructions>\nTidy up the code\n</bot_instructions>");
    expect(system(body)).toContain("- seo: Use for seo");
    expect(system(body)).not.toContain("- ads: Use for ads");
    expect(mocks.buildMcp).toHaveBeenCalledWith(expect.objectContaining({ entries: [link("pc1")] }));
  });

  it("denies an approval at once instead of asking", async () => {
    startBot();
    await drive(MODEL, [DONE], "");
    const { approvalGate } = mocks.buildMcp.mock.calls[0][0];
    await expect(approvalGate({ server: { displayName: "Supabase" }, toolName: "execute_sql" }))
      .resolves.toMatchObject({ approved: false });
    expect(called(mocks.mutation)).not.toContain("system:createMcpApproval");
  });

  it("never runs a tool the model names but the bot doesn't have", async () => {
    startBot();
    const outcome = await drive(MODEL, [{ data: toolCall("deleteFiles", { paths: ["notes.md"] }) }, DONE], "");
    const [first, second] = outcome.inferenceBodies as ChatBody[];

    expect(toolNames(first)).not.toContain("deleteFiles");
    expect(called(mocks.mutation)).not.toContain("system:deleteFile");
    expect(called(mocks.mutation).filter((name) => /file/i.test(name))).toEqual([]);
    expect(String(second.messages.find((message) => message.role === "tool")?.content))
      .toContain('There is no tool named \\"deleteFiles\\"');
    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: true } });
    expect(replies()).toEqual([expect.objectContaining({ content: "Done." })]);
  });

  it("does not swarm, whatever the event says", async () => {
    startBot({ toolNames: ["editFile"] });
    const body = request(await drive(MODEL, [DONE], "", { mode: "swarm" }));
    expect(toolNames(body)).toEqual(["editFile", "checkBuild", "loadSkill", "supabase__list_tables"]);
    expect(called(mocks.query)).not.toContain("swarm:getSwarmSettings");
  });

  it("treats the event's text as data: it forces no skill", async () => {
    startBot({ toolNames: ["editFile"] });
    const body = request(await drive(MODEL, [DONE], "/seo do it"));
    expect(system(body)).not.toContain("## Active skills");
    expect(String(body.messages.at(-1)!.content)).toContain("<outside_data>\n/seo do it\n</outside_data>");
    const checkpoint = mocks.mutation.mock.calls.find(([ref]) => getFunctionName(ref) === "system:createProjectCheckpoint");
    expect(checkpoint![1].label).toMatch(/^Run "Tidy"/);
    expect(checkpoint![1].label).not.toContain("outside_data");
  });

  it("makes no checkpoint when it can only read", async () => {
    startBot();
    await drive(MODEL, [DONE], "");
    expect(called(mocks.mutation)).not.toContain("system:createProjectCheckpoint");
  });

  it.each([
    [["writeFiles"], false],
    [["readFiles", "writeFiles", "editFile", "deleteFiles"], true],
  ])("with %j, gets the repair after the run only when it has every tool the repair uses", async (picked, repaired) => {
    startBot({ toolNames: picked });
    const write = { data: toolCall("writeFiles", { files: [{ path: "a.ts", content: "x" }] }) };
    await drive(MODEL, [write, DONE], "");
    // Not a count: the mock is no step, so each replay calls it again.
    expect(mocks.repairBuild.mock.calls.length > 0).toBe(repaired);
  });

  it("asks before every model call whether its run is still going, and ends when it is not", async () => {
    startBot();
    const list = { data: toolCall("listFiles") };
    const whole = await drive(MODEL, [list, list, DONE], "");
    expect(whole.inferenceBodies).toHaveLength(3);
    expect(called(mocks.mutation).filter((name) => name === "botRuns:admitModelCall")).toHaveLength(3);

    mocks.mutation.mockClear();
    mocks.mutation.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "credits:recordRunUsage") running = false;
      return answerMutation(ref);
    });
    const stopped = await drive(MODEL, [list, DONE], "");
    expect(stopped.inferenceBodies).toHaveLength(1);
    expect(replies()).toEqual([expect.objectContaining({ content: "This run was stopped. The run ended before it finished.", outcome: "error" })]);
  });

  const ownKey = { keyId: "key_1", modelId: "gpt-6.1-sol" };
  const onOwnKey = () => {
    admission = { allowed: true, limit: null, runModel: { ...ownKey, label: "Mine" } };
    mocks.openProviderKey.mockResolvedValue("sk-user");
    const answer = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (ref) => getFunctionName(ref) === "system:getAiProviderKeyForRun"
      ? { _id: "key_1", userId: "user_1", provider: "openai", label: "Work key", status: "active" } : answer(ref));
  };
  const big = { data: { ...toolCall("listFiles"), usage: { prompt_tokens: 600_000, completion_tokens: 0 } } };

  it("on its owner's own key, stops at the token limit in its own words", async () => {
    startBot();
    onOwnKey();
    const outcome = await drive(ownKey, [big, big, { data: text("Half done.") }], "");
    expect(outcome.inferenceBodies).toHaveLength(3); // 1.2 million tokens, then the summary
    expect(replies()).toMatchObject([{
      content: expect.stringMatching(/^Half done\.\n\nThis run stopped because it used 1,000,000 tokens/), stoppedByLimit: true,
    }]);
  });

  // $0.05 at the test catalog's price: 5 credits or more, so either limit is reached by the first call.
  const costly = { data: { ...toolCall("listFiles"), usage: { prompt_tokens: 50_000, completion_tokens: 0 } } };

  it.each([
    [5, "This run stopped because it reached this bot's limit per run (credits: 5)."],
    [3, "ran out of credits"], // the owner's balance was the lower one
  ])("says that a limit ended it when its credit limit is %i", async (limit, words) => {
    startBot();
    admission = { ...BOT_ADMISSION, limit };
    await drive(MODEL, [costly, { data: text("Half done.") }], "");
    expect(replies()).toMatchObject([{ content: expect.stringContaining(words), stoppedByLimit: true }]);
    expect(replies()[0]).not.toHaveProperty("outcome");
  });

  it("leaves a run that was going in circles a failure, even when its summary reaches the limit", async () => {
    startBot();
    const missing = { data: toolCall("readFiles", { paths: ["nope.ts"] }) };
    await drive(MODEL, [...Array.from({ length: MAX_SAME_ERROR }, () => missing), { data: { ...text("Stuck."), usage: costly.data.usage } }], "");
    expect(replies()).toMatchObject([{ stuck: { reason: "repeated-error" } }]);
    expect(replies()[0]).not.toHaveProperty("stoppedByLimit");
  });

  it("doesn't say so below its limit", async () => {
    startBot();
    await drive(MODEL, [DONE], "");
    expect(replies()[0]).not.toHaveProperty("stoppedByLimit");
  });

  it("leaves a user's run on their own key without a token limit", async () => {
    onOwnKey();
    const outcome = await drive(ownKey, [big, big, big, DONE], "hi");
    expect(outcome.inferenceBodies).toHaveLength(4);
    expect(replies()).toMatchObject([{ content: "Done." }]);
    expect(replies()[0]).not.toHaveProperty("stoppedByLimit");
  });

  it("gets no first-build prompt and doesn't end the user's first build", async () => {
    startBot({ toolNames: ["writeFiles"] });
    const answer = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (ref) => {
      const name = getFunctionName(ref);
      if (name === "projects:conversationNeedsFirstBuildForServer") return true;
      return name === "system:getProjectFiles" ? [] : answer(ref);
    });
    const body = request(await drive(MODEL, [DONE], ""));
    expect(system(body)).not.toContain("## First build");
    expect(called(mocks.query)).not.toContain("projects:conversationNeedsFirstBuildForServer");
    expect(called(mocks.mutation)).not.toContain("projects:completeFirstBuild");
  });

  it("ends with the reason when it is refused, before any inference", async () => {
    startBot();
    bot = { allowed: false, reason: "This bot is switched off." };
    const outcome = await drive(MODEL, [DONE], "");
    expect(outcome.inferenceBodies).toEqual([]);
    expect(replies()).toEqual([expect.objectContaining({ content: refusedRunReply("This bot is switched off."), outcome: "error", ending: "error" })]);
  });

  it("writes nothing when its message is already over", async () => {
    startBot();
    bot = { allowed: false };
    await drive(MODEL, [DONE], "");
    expect(mocks.mutation).not.toHaveBeenCalled();
  });
});
