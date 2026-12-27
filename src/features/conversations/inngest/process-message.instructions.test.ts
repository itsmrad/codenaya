/**
 * Project instructions in a real `processMessage` run (#299): saved text goes
 * in the system prompt right after the base prompt, and nothing is added when
 * the project has none.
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

import { CODING_AGENT_SYSTEM_PROMPT, codingPromptFor } from "./constants";
import { drive, text } from "./process-message.driver";

let project: { ownerId: string; instructions?: string };
let envVars: () => unknown = () => [];
/** The project's text files by path; "docs/AGENTS.md" sits in a folder. */
let files: Record<string, string> = {};
const fileRows = () => [
  { _id: "docs", name: "docs", type: "folder" },
  ...Object.keys(files).map((path) => ({
    _id: path, name: path.split("/").at(-1), type: "file", ...(path.startsWith("docs/") ? { parentId: "docs" } : {}),
  })),
];

const QUERIES: Record<string, (args: { fileId: string }) => unknown> = {
  "system:getConversationById": () => ({ title: "Existing chat" }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => project,
  "system:getProjectMcpConnections": () => [],
  "system:getEnvVarsForSandbox": () => envVars(),
  "system:getProjectFiles": () => (Object.keys(files).length > 0 ? fileRows() : []),
  "system:getFileById": ({ fileId }) => ({ _id: fileId, type: "file", content: files[fileId] }),
  "system:getProjectSkills": () => [
    {
      key: "user:seo",
      name: "seo",
      description: "Use when adding seo",
      body: "# seo",
      source: "user",
      scope: "project",
      enabled: true,
      updatedAt: 1,
    },
  ],
};

interface ChatBody {
  messages: Array<{ role: string; content: unknown }>;
  tools?: unknown[];
}

const systemPrompt = async () => {
  const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: text("Done.") }]);
  const request = (outcome.inferenceBodies as ChatBody[]).find((body) => body.tools?.length);
  return String(request?.messages[0].content);
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.query.mockImplementation(async (ref, args) => QUERIES[getFunctionName(ref)]?.(args));
  mocks.mutation.mockResolvedValue(null);
  envVars = () => [];
  files = {};
});

describe("processMessage project instructions", () => {
  it("puts saved instructions right after the base prompt", async () => {
    project = { ownerId: "user_1", instructions: "Keep the green brand colour." };

    const prompt = await systemPrompt();

    expect(prompt).toContain(
      `${codingPromptFor("<design_kit ", true)}\n\n## Project instructions (from the user)`,
    );
    expect(prompt).toContain(
      "<project_instructions>\nKeep the green brand colour.\n</project_instructions>",
    );
    expect(prompt.indexOf("</project_instructions>")).toBeLessThan(
      prompt.indexOf("## Available skills"),
    );
  });

  it("adds nothing when the project has no instructions", async () => {
    project = { ownerId: "user_1" };
    files = { "README.md": "Hello." };

    const prompt = await systemPrompt();

    expect(prompt).not.toContain("## Project instructions");
    expect(prompt).toContain(`${CODING_AGENT_SYSTEM_PROMPT}\n\n## Available skills`);
  });
});

describe("processMessage repository instructions", () => {
  beforeEach(() => {
    project = { ownerId: "user_1", instructions: "Keep the green brand colour." };
  });

  it("puts AGENTS.md after the owner's instructions and before what changes more often", async () => {
    files = { "AGENTS.md": "Use tabs.", "CLAUDE.md": "Use spaces." };

    const prompt = await systemPrompt();

    expect(prompt).toContain("<repository_instructions>\n> Use tabs.\n</repository_instructions>");
    expect(prompt).not.toContain("Use spaces.");
    const order = ["</project_instructions>", "\n<repository_instructions>", "## Available skills", "## Project files"]
      .map((marker) => prompt.indexOf(marker));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(-1);
  });

  it("reads the file again on the next run", async () => {
    files = { "AGENTS.md": "Use tabs." };
    await systemPrompt();
    files = { "AGENTS.md": "Use two spaces." };

    expect(await systemPrompt()).toContain("> Use two spaces.");
  });

  it("falls back to CLAUDE.md, and ignores files in folders", async () => {
    files = { "CLAUDE.md": "Use spaces.", "docs/AGENTS.md": "Folder rule." };

    const prompt = await systemPrompt();

    expect(prompt).toContain("> Use spaces.");
    expect(prompt).not.toContain("Folder rule.");
  });

  it("adds nothing without either file", async () => {
    files = { "docs/AGENTS.md": "Folder rule." };

    expect(await systemPrompt()).not.toContain("<repository_instructions>");
  });
});

describe("processMessage environment variables", () => {
  it("lists the project's variable names but never their values", async () => {
    project = { ownerId: "user_1" };
    envVars = () => [
      { key: "VITE_API_URL", visibility: "public", plainValue: "CANARY_VALUE_123", maskedPreview: "CANARY_VALUE_123" },
      { key: "STRIPE_SECRET_KEY", visibility: "secret", maskedPreview: "CANARY_MASK_456", ciphertext: "CANARY_CIPHER_789" },
    ];

    const prompt = await systemPrompt();

    expect(prompt).toContain("Set in this project (names only): VITE_API_URL, STRIPE_SECRET_KEY.");
    expect(prompt).not.toMatch(/CANARY_/);
    expect(prompt).not.toMatch(/\bsetEnvVar\b/);
  });

  it("still gives the names-only guidance when the names can't be read", async () => {
    project = { ownerId: "user_1" };
    envVars = () => {
      throw new Error("Convex unavailable");
    };

    const prompt = await systemPrompt();

    expect(prompt).toContain("## Environment variables");
    expect(prompt).not.toContain("Set in this project");
    expect(prompt).toContain("Environment Variables panel");
  });
});
