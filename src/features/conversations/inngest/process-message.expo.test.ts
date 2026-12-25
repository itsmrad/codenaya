/**
 * Phone apps with Expo (#345) in a real `processMessage` run: which runs get the Expo rules
 * and tool, and that every other run sends exactly what it sent before.
 */

import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});

import { DEFAULT_CONVERSATION_TITLE } from "../constants";
import { CODING_AGENT_SYSTEM_PROMPT, EXPO_FIRST_BUILD_APP_NOTE, EXPO_STARTER_IN_PLACE_NOTE, EXPO_STARTER_RECOVERY_NOTE } from "./constants";
import { EXPO_STARTER } from "./expo-starter";
import { NEXT_APP_STARTER } from "./next-starter";
import { drive, text } from "./process-message.driver";
import { TANSTACK_START_STARTER } from "./tanstack-start-starter";
import { VITE_REACT_STARTER } from "./vite-starter";

let projectFiles: unknown[];
const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: DEFAULT_CONVERSATION_TITLE }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => projectFiles,
  "files:getBuildFiles": () => projectFiles,
  "system:getProjectSkills": () => [],
  "projects:conversationNeedsFirstBuildForServer": () => true,
};

interface ChatBody {
  messages: Array<{ role: string; content: unknown }>;
  tools?: Array<{ function: { name: string } }>;
}

const PHONE = "Build a mobile app for tracking habits";
const inJson = (note: string) => JSON.stringify(note).slice(1, -1);
const rows = (starter: ReadonlyArray<{ path: string }>, more: string[] = []) =>
  [...starter.map(({ path }) => path), ...more].map((path) => ({ _id: `id:${path}`, name: path, type: "file" }));

/** What the coding model was sent. */
const sent = async (prompt: string, switchedOn: boolean) => {
  vi.stubEnv("EXPO_ENABLED", switchedOn ? "true" : undefined);
  const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [{ data: text("Built it.") }], prompt);
  const body = (outcome.inferenceBodies as ChatBody[]).find(({ tools }) => tools)!;
  return { body: JSON.stringify(body), tools: body.tools!.map((tool) => tool.function.name) };
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.stubEnv("E2B_API_KEY", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockResolvedValue(null);
  projectFiles = [];
});

describe("processMessage and Expo (#345)", () => {
  it.each([
    ["an empty project", () => []],
    ["a Vite starter", () => rows(VITE_REACT_STARTER)],
    ["a Next starter", () => rows(NEXT_APP_STARTER)],
    ["a TanStack Start starter", () => rows(TANSTACK_START_STARTER)],
    ["a web app of its own", () => rows(VITE_REACT_STARTER, ["src/pages/Home.tsx"])],
  ])("sends a web request on %s byte for byte the same with the switch on", async (_name, seed) => {
    projectFiles = seed();
    const off = await sent("Build a todo app", false);
    const on = await sent("Build a todo app", true);
    expect(on.body).toBe(off.body);
    expect(on.body).not.toMatch(/<expo>|scaffoldExpoApp|React Native/);
  });

  it("keeps Expo out of the prompt every web run starts with", () => {
    expect(CODING_AGENT_SYSTEM_PROMPT).not.toMatch(/\bexpo\b|react[ -]native/i);
  });

  it("keeps an existing web app on the web when a phone app is asked for", async () => {
    projectFiles = rows(VITE_REACT_STARTER, ["src/pages/Home.tsx"]);
    const { body, tools } = await sent(PHONE, true);
    expect(tools).toContain("scaffoldViteApp");
    expect(body).not.toMatch(/<expo>|scaffoldExpoApp/);
  });

  it("builds on the Expo starter alone", async () => {
    projectFiles = rows(EXPO_STARTER);
    const { body, tools } = await sent(PHONE, true);
    expect(tools).toContain("scaffoldExpoApp");
    expect(body).toContain("<expo>");
    expect(body).toContain(inJson(EXPO_FIRST_BUILD_APP_NOTE));
    expect(body).toContain(inJson(EXPO_STARTER_IN_PLACE_NOTE));
    expect(body).not.toMatch(/scaffoldViteApp|<design_kit/);
  });

  it("asks for the starter when a phone request finds an empty project", async () => {
    const { body, tools } = await sent(PHONE, true);
    expect(tools).toContain("scaffoldExpoApp");
    expect(body).toContain(inJson(EXPO_STARTER_RECOVERY_NOTE));
    expect(body).not.toContain("scaffoldViteApp");
  });

  it("gives an Expo project of any kind the rules, without the starter's notes", async () => {
    projectFiles = rows(EXPO_STARTER, ["src/app/settings.tsx"]);
    const { body } = await sent("Add a settings screen", true);
    expect(body).toContain("<expo>");
    expect(body).not.toContain(inJson(EXPO_STARTER_IN_PLACE_NOTE));
    expect(body).not.toContain(inJson(EXPO_STARTER_RECOVERY_NOTE));
  });

  it.each([["empty", () => []], ["Expo", () => rows(EXPO_STARTER)]])("adds nothing with the switch off, on an %s project", async (_name, seed) => {
    projectFiles = seed();
    const { body, tools } = await sent(PHONE, false);
    expect(tools).toContain("scaffoldViteApp");
    expect(body).not.toMatch(/<expo>|scaffoldExpoApp/);
  });
});
