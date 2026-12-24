/**
 * Skills in a real `processMessage` run: the enabled skills' index goes in the
 * system prompt, `loadSkill` returns a body from the run's resolved skills,
 * and the call is recorded as a step for the chat's run block.
 */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
}));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});

import { TODO_PROMPT } from "./tools/update-todos";
import { PLAN_MODE_PROMPT } from "../plan-mode";
import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { drive, text } from "./process-message.driver";

const SEO_BODY = "# SEO\nAdd a sitemap.ts and metadata exports.";

const skill = (name: string, enabled = true) => ({
  key: `user:${name}`,
  name,
  description: `Use when adding ${name}`,
  body: name === "seo-metadata" ? SEO_BODY : `# ${name}`,
  source: "user",
  scope: "project",
  enabled,
  updatedAt: 1,
});

let projectSkills: () => unknown;

const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: DEFAULT_CONVERSATION_TITLE }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => [{ _id: "readme", name: "README.md", type: "file" }],
  "system:getProjectSkills": () => projectSkills(),
};

const loadSkillCall = (name: string) => ({
  choices: [
    {
      message: {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "call_skill",
            type: "function",
            function: { name: "loadSkill", arguments: JSON.stringify({ name }) },
          },
        ],
      },
      finish_reason: "tool_calls",
    },
  ],
});

interface ChatBody {
  messages: Array<{ role: string; content: unknown }>;
  tools?: Array<{ function: { name: string } }>;
}

/** The coding agent's requests (the title agent's carry no tools). */
const codingRequests = (bodies: unknown[]) =>
  (bodies as ChatBody[]).filter((body) => body.messages[0]?.role === "system" && body.tools);

const systemPrompt = (body: ChatBody) => String(body.messages[0].content);
const toolNames = (body: ChatBody) => (body.tools ?? []).map((t) => t.function.name);

const PLATFORM_MODEL = { modelId: "x-ai/grok-4.7" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  projectSkills = () => [skill("seo-metadata"), skill("stripe", false)];
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockResolvedValue(null);
});

describe("processMessage with skills", () => {
  it("keeps the project prefix identical before slash skills and plan mode", async () => {
    // An MCP outage adds a real integrations warning, exposing ordering regressions.
    mocks.query.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "system:getProjectMcpConnections") throw new Error("MCP offline");
      return QUERIES[getFunctionName(ref)]?.();
    });
    const plain = await drive(PLATFORM_MODEL, [{ data: text("Done.") }]);
    const forced = await drive(PLATFORM_MODEL, [{ data: text("Done.") }],
      "/seo-metadata /nope add a sitemap", { mode: "plan" });
    // The checklist note ends a normal run's prompt; a plan run has none.
    const prefix = systemPrompt(codingRequests(plain.inferenceBodies)[0]).replace(TODO_PROMPT, "");
    const prompt = systemPrompt(codingRequests(forced.inferenceBodies)[0]);
    expect(prefix).toContain("## Available skills");
    expect(prefix).toContain("Integrations could not be loaded");
    expect(prompt.slice(0, prefix.length)).toBe(prefix);
    const suffix = prompt.slice(prefix.length);
    expect(suffix).toContain("## Active skills");
    expect(suffix).toContain("## Unavailable skills");
    expect(suffix).toContain(SEO_BODY);
    expect(suffix.endsWith(PLAN_MODE_PROMPT)).toBe(true);
  });

  it("indexes enabled skills and loads a body on demand", async () => {
    const outcome = await drive(PLATFORM_MODEL, [
      { data: loadSkillCall("seo-metadata") },
      { data: text("Added SEO metadata.") },
    ]);

    expect(outcome.finalType).toBe("function-resolved");
    const [first, second] = codingRequests(outcome.inferenceBodies);
    const prompt = systemPrompt(first);
    expect(prompt).toContain("## Available skills");
    expect(prompt).toContain("- seo-metadata: Use when adding seo-metadata");
    expect(prompt).not.toContain(SEO_BODY);
    expect(prompt).not.toContain("stripe");
    expect(toolNames(first)).toContain("loadSkill");

    // The tool result fed back to the model carries the full body.
    expect(JSON.stringify(second.messages)).toContain("Add a sitemap.ts and metadata exports.");

    const steps = mocks.mutation.mock.calls
      .filter(([ref]) => getFunctionName(ref) === "system:upsertMessageSteps")
      .flatMap(([, args]) => args.steps);
    expect(steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tool: "loadSkill", targets: ["seo-metadata"] }),
        expect.objectContaining({ tool: "loadSkill", status: "done" }),
      ]),
    );
    // Only the resolve step read skills: loading the body made no Convex call.
    expect(
      mocks.query.mock.calls.filter(([ref]) => getFunctionName(ref) === "system:getProjectSkills"),
    ).toHaveLength(1);
  });

  it("preloads skills forced with /name and records them as used", async () => {
    const outcome = await drive(
      PLATFORM_MODEL,
      [{ data: text("Added SEO metadata.") }],
      "/seo-metadata /stripe /nope add a sitemap",
    );

    expect(outcome.finalType).toBe("function-resolved");
    const prompt = systemPrompt(codingRequests(outcome.inferenceBodies)[0]);
    expect(prompt).toContain("## Active skills");
    expect(prompt).toContain(SEO_BODY);
    expect(prompt).toContain("Skill /stripe is not enabled in this project");
    expect(prompt).toContain("Skill /nope is not enabled in this project");
    expect(prompt).not.toContain("# stripe");

    const steps = mocks.mutation.mock.calls
      .filter(([ref]) => getFunctionName(ref) === "system:upsertMessageSteps")
      .flatMap(([, args]) => args.steps);
    expect(steps).toContainEqual(
      expect.objectContaining({
        tool: "loadSkill",
        targets: ["seo-metadata"],
        status: "done",
      }),
    );
  });

  it("leaves the prompt and tools alone when no skill is enabled", async () => {
    projectSkills = () => [skill("stripe", false)];

    const outcome = await drive(PLATFORM_MODEL, [
      { data: text("Done.") },
    ]);

    const [first] = codingRequests(outcome.inferenceBodies);
    expect(systemPrompt(first)).not.toContain("## Available skills");
    expect(toolNames(first)).not.toContain("loadSkill");
  });

  it("runs without skills when they cannot be loaded", async () => {
    projectSkills = () => {
      throw new Error("Convex unavailable");
    };

    const outcome = await drive(PLATFORM_MODEL, [
      { data: text("Done.") },
    ]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(toolNames(codingRequests(outcome.inferenceBodies)[0])).not.toContain("loadSkill");
  });
});
