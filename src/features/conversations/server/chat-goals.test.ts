/// <reference types="vite/client" />
/**
 * A goal end to end: POST /api/messages and the real `processMessage` against
 * the real Convex functions, round after round.
 */
import { convexTest } from "convex-test";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), query: vi.fn(), mutation: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));

import { POST as stop } from "@/app/api/messages/cancel/route";
import { POST as sendMessage } from "@/app/api/messages/route";
import { inngest } from "@/inngest/client";
import { AGENT_MESSAGE_RATE_LIMIT, checkRateLimit, resetRateLimits } from "@/lib/rate-limit";

import type { Id } from "../../../../convex/_generated/dataModel";
import schema from "../../../../convex/schema";
import { GOAL_ACTIVE_CODE, GOAL_LIMIT_REPLY, GOAL_STOPS } from "../goal";
import { drive, text, toolCall } from "../inngest/process-message.driver";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const OWNER = "user_owner";
const MODEL = { modelId: "x-ai/grok-4.7" };
const GOAL = "Every page has a footer";
const LIMITS = { maxRounds: 3, maxCredits: 20 };

type AnyRef = FunctionReference<"query" | "mutation">;
let t: ReturnType<typeof convexTest>;
let projectId: Id<"projects">;
let chatId: Id<"conversations">;
let sent: MockInstance<typeof inngest.send>;

const call = (kind: "query" | "mutation") => async (ref: AnyRef, args: Record<string, unknown>) => {
  if (getFunctionName(ref) === "platformCatalog:getForServer") {
    const id = MODEL.modelId;
    const models = [{
      id, name: id, vendor: "x", provider: "openrouter", providerModelId: id, vision: false,
      tools: "confirmed", access: "everyone", hidden: false, pricing: { mode: "blended", usdPerMTok: 1 },
    }];
    return { models, defaultModelId: id, utilityModelId: id };
  }
  return await (t[kind] as (ref: AnyRef, args: unknown) => Promise<unknown>)(ref, args);
};

beforeEach(async () => {
  vi.resetAllMocks();
  resetRateLimits();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-dummy");
  // Off: a goal's own limit holds there too.
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  sent = vi.spyOn(inngest, "send").mockResolvedValue({ ids: ["e1"] });
  mocks.auth.mockResolvedValue({ userId: OWNER });
  mocks.query.mockImplementation(call("query"));
  mocks.mutation.mockImplementation(call("mutation"));
  t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    projectId = await ctx.db.insert("projects", { name: "App", ownerId: OWNER, updatedAt: 1 });
    chatId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const post = (body: unknown) => new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) });
const start = (more: object = {}) => sendMessage(post({ conversationId: chatId, message: GOAL, model: MODEL, goal: LIMITS, ...more }));
const goals = () => t.run((ctx) => ctx.db.query("chatGoals").collect());
const messages = () => t.run((ctx) => ctx.db.query("messages").collect());
const waiting = () => t.run((ctx) => ctx.db.query("queuedMessages").collect());
const rounds = () => sent.mock.calls.map(([event]) => event as { name: string; data: Record<string, unknown> })
  .filter(({ name }) => name === "message/sent").map(({ data }) => data);
/** The agent on the newest event sent, answering with `answers`. */
const run = (...answers: object[]) => {
  const { model, message, ...ids } = rounds().at(-1)!;
  return drive(model as never, answers.map((data) => ({ data })), message as string, ids);
};

let file = 0;
const write = (content = "ok") => toolCall("createFiles", { parentId: "", files: [{ name: `note-${++file}.md`, content }] });
const report = (met: boolean, remaining = "") => toolCall("reportGoal", { met, remaining });
const bodies = (outcome: Awaited<ReturnType<typeof run>>) =>
  outcome.inferenceBodies as { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] }[];
const toolNames = (outcome: Awaited<ReturnType<typeof run>>) => bodies(outcome)[0].tools!.map((tool) => tool.function.name);

describe("a goal", () => {
  it("goes on round after round until the agent finds it met", async () => {
    expect((await start()).status).toBe(200);
    const [{ _id: goalId }] = await goals();
    const first = await run(write(), report(false, "- The settings page"), text("Half done."));
    expect(toolNames(first)).toContain("reportGoal");
    // The goal and the round are in the user's turn, not in the system prompt.
    const [system, request] = bodies(first)[0].messages;
    expect(request.content).toContain(`round 1 of at most 3`);
    expect(request.content).toContain(JSON.stringify(GOAL));
    expect(JSON.stringify(system.content)).not.toContain(GOAL);

    expect(rounds()).toHaveLength(2);
    expect(rounds()[1]).toMatchObject({
      goalId, conversationId: chatId, ownerId: OWNER, model: MODEL,
      message: "Keep working on the goal (round 2 of 3).\n\nStill open after the last round:\n- The settings page",
    });
    const second = await run(report(true), text("All done."));
    expect(JSON.stringify(bodies(second)[0].messages)).toContain("round 2 of at most 3");
    expect(await goals()).toMatchObject([{ status: "reached", round: 2 }]);
    expect(rounds()).toHaveLength(2);
    expect(await waiting()).toEqual([]);
    expect((await messages()).filter(({ status }) => status === "processing")).toEqual([]);
  });

  it("is off for every other message", async () => {
    await start({ goal: undefined });
    const outcome = await run(write(), text("Done."));
    expect(toolNames(outcome)).not.toContain("reportGoal");
    expect(mocks.query.mock.calls.some(([ref]) => getFunctionName(ref).startsWith("chatGoals:"))).toBe(false);
    expect(rounds()).toHaveLength(1);
    expect(rounds()[0]).not.toHaveProperty("goalId");
    expect(await goals()).toEqual([]);
  });

  it("ends after its last round, whatever the agent says", async () => {
    await start();
    for (let i = 0; i < 6 && (await goals())[0].status === "active"; i++) await run(write(), report(false, "More"), text("Going on."));
    expect(rounds()).toHaveLength(LIMITS.maxRounds);
    expect(await goals()).toMatchObject([{ status: "stopped", endReason: GOAL_STOPS.rounds }]);
  });

  it("ends after two rounds that changed nothing, also when the agent never reports", async () => {
    await start({ goal: { maxRounds: 20, maxCredits: 20 } });
    await run(text("I looked around."));
    await run(text("I looked again."));
    expect(rounds()).toHaveLength(2);
    expect(await goals()).toMatchObject([{ status: "stopped", endReason: GOAL_STOPS.idle }]);
  });

  it("stops inside a round at its own credit limit", async () => {
    // 40,000 tokens at $1 a million are 6 credits.
    const usage = { usage: { prompt_tokens: 40_000, completion_tokens: 0 } };
    await start({ goal: { maxRounds: 20, maxCredits: 10 } });
    await run({ ...write(), ...usage }, report(false, "More"), text("Going on."));
    expect(await goals()).toMatchObject([{ status: "active", creditsUsed: 6 }]);
    const outcome = await run({ ...write(), ...usage }, text("Out of credits."), write());
    // Its first call used up the 4 that were left: one summary, no more work.
    expect(outcome.inferenceBodies).toHaveLength(2);
    expect(await goals()).toMatchObject([{ status: "stopped", endReason: GOAL_STOPS.credits, creditsUsed: 12 }]);
    expect((await messages()).at(-1)!.content).toContain(GOAL_LIMIT_REPLY);
    // Not "credits": the account still has some.
    expect((await messages()).at(-1)!.ending).toBe("run_limit");
    expect(rounds()).toHaveLength(2);
  });

  it("goes on over a build with errors, and isn't met on one", async () => {
    await t.run((ctx) => ctx.db.insert("files", { projectId, name: "package.json", type: "file", content: "{", updatedAt: 1 }));
    await start();
    const broken = toolCall("createFiles", { parentId: "", files: [{ name: "main.ts", content: 'import { a } from "./missing";\na();\n' }] });
    await run(broken, report(true), toolCall("checkBuild"), text("Done."));
    const [goal] = await goals();
    expect(goal).toMatchObject({ status: "active", round: 2 });
    expect((await messages()).filter(({ role }) => role === "assistant")[0].content).toContain("**Build check:**");
    expect(rounds()).toHaveLength(2);
    expect(await waiting()).toEqual([]);
  });

  it("stops when the model gives no answer", async () => {
    await start();
    await run(write(), text(""), text(""));
    expect(await goals()).toMatchObject([{ status: "stopped", endReason: GOAL_STOPS.error }]);
    expect(rounds()).toHaveLength(1);
  });

  it("asks again for a report that holds a credential, and stores none", async () => {
    await start();
    const outcome = await run(write(), report(false, `Use ghp_${"a1B2".repeat(9)}`), text("Done."));
    expect(JSON.stringify(bodies(outcome).at(-1)!.messages)).toContain("leave out keys");
    expect((await goals())[0].report).toBeUndefined();
  });
});

describe("a goal that can't start or go on", () => {
  it.each<[string, object, number]>([
    ["no rounds", { goal: { maxRounds: 0, maxCredits: 5 } }, 400],
    ["too many rounds", { goal: { maxRounds: 21, maxCredits: 5 } }, 400],
    ["no credit limit", { goal: { maxRounds: 5 } }, 400],
    ["a fraction of a credit", { goal: { maxRounds: 5, maxCredits: 0.5 } }, 400],
    ["no text", { message: "  " }, 400],
    ["a long text", { message: "x".repeat(2_001) }, 400],
    ["swarm mode", { mode: "swarm" }, 400],
    ["plan mode", { mode: "plan" }, 400],
    ["a steered send", { delivery: "steer" }, 400],
    ["a credential", { message: `ghp_${"a1B2".repeat(9)}` }, 422],
  ])("is refused with %s", async (_name, more, status) => {
    expect((await start(more)).status).toBe(status);
    expect(await goals()).toEqual([]);
    expect(await messages()).toEqual([]);
  });

  it("is refused for another user, and without a model", async () => {
    mocks.auth.mockResolvedValue({ userId: "user_stranger" });
    expect((await start()).status).toBe(404);
    mocks.auth.mockResolvedValue({ userId: OWNER });
    vi.stubEnv("OPENROUTER_API_KEY", "");
    expect((await start()).ok).toBe(false);
    expect(await goals()).toEqual([]);
  });

  it("is refused while another one goes on", async () => {
    await start();
    const response = await start();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: GOAL_ACTIVE_CODE });
    expect(await goals()).toHaveLength(1);
  });

  it("isn't left active when the agent service is down", async () => {
    sent.mockRejectedValue(new Error("connect ECONNREFUSED"));
    expect((await start()).status).toBe(502);
    expect(await goals()).toMatchObject([{ status: "stopped" }]);
  });

  it.each<[string, () => void, RegExp]>([
    ["the model's access", () => vi.stubEnv("OPENROUTER_API_KEY", ""), /\w/],
    ["the rate limit", () => { for (let i = 0; i < 10; i++) checkRateLimit(OWNER, AGENT_MESSAGE_RATE_LIMIT); }, /a lot of runs/],
  ])("stops when %s refuses its next round", async (_name, change, reason) => {
    await start();
    const query = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (ref: AnyRef, args: Record<string, unknown>) => {
      if (getFunctionName(ref) === "messageQueue:next") change();
      return await query(ref, args);
    });
    await run(write(), text("Going on."));
    expect(rounds()).toHaveLength(1);
    expect(await goals()).toMatchObject([{ status: "stopped", endReason: expect.stringMatching(reason) }]);
    expect(await waiting()).toEqual([]);
  });

  it("stops with Stop, and the user's messages wait", async () => {
    await start();
    await sendMessage(post({ conversationId: chatId, message: "Mine", model: MODEL }));
    await stop(post({ projectId, source: "button" }));
    expect(await goals()).toMatchObject([{ status: "stopped", endReason: GOAL_STOPS.cancelled }]);
    expect(await waiting()).toMatchObject([{ content: "Mine", paused: expect.any(String) }]);
    // The run the backend still had finds its reply ended.
    await run(write(), report(true), text("Done."));
    expect(rounds()).toHaveLength(1);
  });
});
