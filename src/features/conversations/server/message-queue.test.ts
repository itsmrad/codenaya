/// <reference types="vite/client" />
/**
 * The message queue end to end (ADR 0020): the routes and the real
 * `processMessage` against the real Convex functions.
 */
import { convexTest } from "convex-test";
import { getFunctionName, type FunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), query: vi.fn(), mutation: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));

import { POST as stop } from "@/app/api/messages/cancel/route";
import { POST as sendNow } from "@/app/api/messages/queued/route";
import { POST as sendMessage } from "@/app/api/messages/route";
import { currentUsage } from "@/features/billing/credits";
import { inngest } from "@/inngest/client";
import { AGENT_MESSAGE_RATE_LIMIT, checkRateLimit, resetRateLimits } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import schema from "../../../../convex/schema";
import { withMentionNote } from "../file-mentions";
import { STEER_NOTE } from "../inngest/constants";
import { RUNNING_REPLY } from "../inngest/lib/conversation-history";
import { drive, text, toolCall } from "../inngest/process-message.driver";
import { startNextQueued } from "./start-queued";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const OWNER = "user_owner";
const MODEL = { modelId: "x-ai/grok-4.7" };

type AnyRef = FunctionReference<"query" | "mutation">;
let t: ReturnType<typeof convexTest>;
let projectId: Id<"projects">;
let chatId: Id<"conversations">;
let otherChatId: Id<"conversations">;
let sent: MockInstance<typeof inngest.send>;
let catalog: string[];
/** Runs once, right before the Convex function of that name. */
let before: Record<string, (() => Promise<unknown>) | undefined>;

const call = (kind: "query" | "mutation") => async (ref: AnyRef, args: Record<string, unknown>) => {
  const name = getFunctionName(ref);
  const hook = before[name];
  before[name] = undefined;
  await hook?.();
  if (name === "platformCatalog:getForServer") {
    const models = catalog.map((id) => ({
      id, name: id, vendor: "x", provider: "openrouter", providerModelId: id, vision: false,
      tools: "confirmed", access: "everyone", hidden: false, pricing: { mode: "blended", usdPerMTok: 1 },
    }));
    return { models, defaultModelId: catalog[0], utilityModelId: catalog[0] };
  }
  return await (t[kind] as (ref: AnyRef, args: unknown) => Promise<unknown>)(ref, args);
};

beforeEach(async () => {
  vi.resetAllMocks();
  resetRateLimits();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-dummy");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  sent = vi.spyOn(inngest, "send").mockResolvedValue({ ids: ["e1"] });
  mocks.auth.mockResolvedValue({ userId: OWNER });
  mocks.query.mockImplementation(call("query"));
  mocks.mutation.mockImplementation(call("mutation"));
  catalog = [MODEL.modelId];
  before = {};
  t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    projectId = await ctx.db.insert("projects", { name: "App", ownerId: OWNER, updatedAt: 1 });
    // A file of its own, so that no design kit's note joins the messages.
    await ctx.db.insert("files", { projectId, name: "README.md", type: "file", updatedAt: 1 });
    chatId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    otherChatId = await ctx.db.insert("conversations", { projectId, title: "Other", updatedAt: 1 });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const post = (body: unknown) => new Request("http://localhost/api", { method: "POST", body: JSON.stringify(body) });
/** What an old client sends: no word about waiting. */
const send = async (message: string, conversationId = chatId, more: object = {}) => {
  const response = await sendMessage(post({ conversationId, message, model: MODEL, ...more }));
  expect(response.status).toBe(200);
  return (await response.json()) as { queued?: true; queuedId: Id<"queuedMessages">; messageId?: Id<"messages"> };
};
const messages = () => t.run((ctx) => ctx.db.query("messages").collect());
const waiting = () => t.run((ctx) => ctx.db.query("queuedMessages").collect());
const running = async () => (await messages()).filter(({ status }) => status === "processing");
const events = (name: string) =>
  sent.mock.calls.map(([event]) => event as { name: string; data: Record<string, unknown> })
    .filter((event) => event.name === name).map(({ data }) => data);
/** The agent on the newest event sent, answering with `answers`. */
const run = (answers: object[] = [text("Done.")], options: object = {}) => {
  const { model, message, ...ids } = events("message/sent").at(-1)!;
  return drive(model as never, answers as never, message as string, ids, options);
};
const answer = [{ data: text("Done.") }];

describe("a message sent during a run", () => {
  it("waits, cancels nothing, and starts when the run completes", async () => {
    const first = await send("First");
    expect(await send("Second")).toMatchObject({ queued: true });
    expect(await send("From the other chat", otherChatId)).toMatchObject({ queued: true });
    expect((await running()).map(({ _id }) => _id)).toEqual([first.messageId]);
    expect(events("message/cancel")).toEqual([]);

    await run(answer);
    expect(events("message/sent").at(-1)).toMatchObject({ message: "Second", conversationId: chatId, ownerId: OWNER, model: MODEL });
    expect(await running()).toHaveLength(1);
    await run(answer);
    expect(events("message/sent").at(-1)).toMatchObject({ message: "From the other chat", conversationId: otherChatId });
    await run(answer);
    expect(events("message/sent")).toHaveLength(3);
    expect(await waiting()).toEqual([]);
    expect(await running()).toEqual([]);
  });

  it("starts once however often the ended run's steps repeat", async () => {
    await send("First");
    await send("Second");
    await send("Third");
    const first = events("message/sent")[0];
    const ended = await run(answer);
    const { model, message, ...ids } = first;
    // The whole ending again, as after a lost answer.
    await drive(model as never, [], message as string, ids, { initialStepState: ended.stepState });
    const partial = Object.fromEntries(Object.entries(ended.stepState).slice(0, -1));
    await drive(model as never, [], message as string, ids, { initialStepState: partial, attempt: 1 });
    expect(events("message/sent").map(({ message }) => message)).toEqual(["First", "Second"]);
    expect(await waiting()).toMatchObject([{ content: "Third" }]);
    expect(await running()).toHaveLength(1);
  });

  it("sends the text of an edit made while it was starting", async () => {
    await send("First");
    const { queuedId } = await send("Second");
    before["messageQueue:send"] = () =>
      t.run((ctx) => ctx.db.patch("queuedMessages", queuedId, { content: "Second, changed", version: 1 }));
    await run(answer);
    expect(events("message/sent").map(({ message }) => message)).toEqual(["First", "Second, changed"]);
  });

  it("is told when too many wait", async () => {
    await send("First");
    resetRateLimits();
    for (let i = 0; i < 10; i++) await send(`${i}`);
    resetRateLimits();
    const response = await sendMessage(post({ conversationId: chatId, message: "More", model: MODEL }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "queue_full", error: expect.stringContaining("already waiting") });
  });
});

describe("a message sent during an import", () => {
  const step = { run: (_id: string, fn: () => unknown) => fn() } as unknown as Parameters<typeof startNextQueued>[0]["step"];
  const importEnds = (status: "completed" | "failed") =>
    mocks.mutation(api.system.updateImportStatus, { internalKey: "ik", projectId, status });

  it("waits, starts nothing, and gets its run when the import is done", async () => {
    await t.run((ctx) => ctx.db.patch("projects", projectId, { importStatus: "importing" }));
    const { queued, queuedId } = await send("First");
    expect(queued).toBe(true);
    // "Send now" doesn't get past the import either.
    expect(await (await sendNow(post({ queuedId }))).json()).toMatchObject({ queued: true });
    expect(await messages()).toEqual([]);
    expect(sent).not.toHaveBeenCalled();

    await importEnds("completed");
    await startNextQueued({ internalKey: "ik", projectId, step });
    expect(events("message/sent")).toMatchObject([{ message: "First", conversationId: chatId, ownerId: OWNER, model: MODEL }]);
    expect(await waiting()).toEqual([]);
  });

  it("starts nothing by itself after a failed one, and can still be sent", async () => {
    await t.run((ctx) => ctx.db.patch("projects", projectId, { importStatus: "importing" }));
    const { queuedId } = await send("First");
    await importEnds("failed");
    await startNextQueued({ internalKey: "ik", projectId, step });
    expect(sent).not.toHaveBeenCalled();
    expect(await waiting()).toMatchObject([{ paused: "The import failed." }]);
    expect((await sendNow(post({ queuedId }))).status).toBe(200);
    expect(events("message/sent")).toMatchObject([{ message: "First" }]);
  });
});

describe("a message added to the run", () => {
  type Body = { messages: { role: string; content: unknown }[]; tools?: unknown[] };
  /** What the model was told by a user in each of the run's turns. */
  const told = (outcome: Awaited<ReturnType<typeof run>>) =>
    (outcome.inferenceBodies as Body[]).filter(({ tools }) => tools?.length)
      .map(({ messages }) => messages.filter(({ role }) => role === "user").map(({ content }) => content));
  const add = (message: string) => send(message, chatId, { delivery: "steer" });
  const USE_BLUE = `${STEER_NOTE}\n\nUse blue`;

  it("is read at the next turn, once, and stays in its place", async () => {
    const { messageId } = await send("First");
    await send("After this");
    // Sent while the first turn's tool runs.
    let turns = 0;
    const answers = [toolCall("listFiles"), toolCall("listFiles"), text("Done.")].map((data) => ({ data }));
    const readSteers = mocks.mutation.getMockImplementation()!;
    mocks.mutation.mockImplementation(async (ref: AnyRef, args: Record<string, unknown>) => {
      if (getFunctionName(ref) === "messageQueue:readSteers" && ++turns === 2) await add("Use blue");
      return await readSteers(ref, args);
    });
    const outcome = await run(answers);
    expect(told(outcome)).toEqual([["First"], ["First", USE_BLUE], ["First", USE_BLUE]]);
    // Where it was read: after the first call's result, before the second call.
    const roles = (outcome.inferenceBodies as Body[]).filter(({ tools }) => tools?.length).at(-1)!.messages.map(({ role }) => role);
    expect(roles).toEqual(["system", "user", "assistant", "tool", "user", "assistant", "tool"]);
    expect(turns).toBe(3);
    expect((await messages()).filter(({ steeredInto }) => steeredInto)).toMatchObject([{ content: "Use blue", steeredInto: messageId }]);

    // The next run knows about it, as part of what was asked before.
    const next = await run(answer);
    expect(told(next)).toEqual([["First\n\nUse blue", "After this"]]);
    expect(events("message/sent").map(({ message }) => message)).toEqual(["First", "After this"]);
  });

  it("is there again on a replay, without a second read", async () => {
    await send("First");
    await add("Use blue");
    const { model, message, ...ids } = events("message/sent")[0];
    const reads = () => mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === "messageQueue:readSteers").length;
    // The worker dies once the second turn began.
    const half = await run([{ data: toolCall("listFiles") }], { cancelWhen: () => reads() === 2 });
    expect(half.finalType).toBe("cancelled");
    const again = await drive(model as never, answer as never, message as string, ids, { initialStepState: half.stepState });
    expect(told(again)).toEqual([["First", USE_BLUE]]);
    expect(reads()).toBe(2);
    expect((await messages()).filter(({ steeredInto }) => steeredInto)).toHaveLength(1);
  });

  it("goes first after a run that ended before reading it", async () => {
    await send("First");
    await send("After this");
    before["system:updateMessageContent"] = () => add("Use blue");
    await run(answer);
    expect(events("message/sent").map(({ message }) => message)).toEqual(["First", "Use blue"]);
    expect(await waiting()).toMatchObject([{ content: "After this" }]);
  });

  it("wakes a swarm's main agent, which may be waiting for its helpers, and nothing else", async () => {
    const { messageId } = await send("Build it", chatId, { mode: "swarm" });
    await send("After this");
    await send("From the other chat", otherChatId, { delivery: "steer" });
    expect(events("swarm/news")).toEqual([]);
    await add("Use blue");
    expect(events("swarm/news")).toEqual([{ messageId }]);
  });

  it("wakes nobody in a normal run, which reads it at its next turn anyway", async () => {
    await send("First");
    await add("Use blue");
    expect(events("swarm/news")).toEqual([]);
  });

  it("is refused like any message when it holds a credential", async () => {
    await send("First");
    const response = await sendMessage(post({ conversationId: chatId, message: `ghp_${"a1B2".repeat(9)}`, model: MODEL, delivery: "steer" }));
    expect(response.status).toBe(422);
    expect(await waiting()).toEqual([]);
  });

  it("tells the agent which files were pointed at, in the request and in what was added", async () => {
    await send("Fix @src/App.tsx");
    await add("And @src/main.tsx");
    const [[asked, added]] = told(await run(answer)) as string[][];
    expect(asked).toBe(withMentionNote("Fix @src/App.tsx"));
    expect(added).toBe(withMentionNote(`${STEER_NOTE}\n\nAnd @src/main.tsx`));
    expect(added).toContain('"src/main.tsx"');
    // The chat keeps what the user wrote.
    expect((await messages())[0].content).toBe("Fix @src/App.tsx");
  });

  it("goes on without it when the read fails, and reads it next turn", async () => {
    await send("First");
    await add("Use blue");
    before["messageQueue:readSteers"] = async () => { throw new Error("fetch failed"); };
    const outcome = await run([{ data: toolCall("listFiles") }, { data: text("Done.") }]);
    expect(told(outcome)).toEqual([["First"], ["First", USE_BLUE]]);
  });
});

describe("a refusal when its turn comes", () => {
  it.each([
    ["the model's access", () => vi.stubEnv("OPENROUTER_API_KEY", ""), /\w/],
    ["the rate limit", () => { for (let i = 0; i < 10; i++) checkRateLimit(OWNER, AGENT_MESSAGE_RATE_LIMIT); }, /a lot of runs/],
    ["a credential", async () => {
      const [row] = await waiting();
      await t.run((ctx) => ctx.db.patch("queuedMessages", row._id, { content: `ghp_${"a1B2".repeat(9)}` }));
    }, /Credentials/],
  ])("of %s pauses the queue with the reason and keeps the message", async (_name, change, reason) => {
    await send("First");
    await send("Second");
    await send("Third");
    before["messageQueue:next"] = async () => change();
    await run(answer);
    expect((await waiting()).map(({ paused }) => paused)).toEqual([expect.stringMatching(reason), expect.stringMatching(reason)]);
    expect(events("message/sent")).toHaveLength(1);
    expect(await running()).toEqual([]);
  });

  it("whose event can't be sent is in the chat as failed, and the rest waits", async () => {
    await send("First");
    await send("Second");
    await send("Third");
    before["messageQueue:next"] = async () => { sent.mockRejectedValue(new Error("connect ECONNREFUSED")); };
    await run(answer);
    expect((await messages()).slice(-2)).toMatchObject([{ content: "Second" }, { status: "completed", content: expect.stringContaining("couldn't start") }]);
    expect(await waiting()).toMatchObject([{ content: "Third", paused: expect.any(String) }]);
  });
});

describe("Stop and Send now", () => {
  const stopRun = () => stop(post({ projectId, source: "button" }));
  const now = (queuedId: string) => sendNow(post({ queuedId }));

  it("keeps what waits until its owner sends it", async () => {
    await send("First");
    const { queuedId } = await send("Second");
    await stopRun();
    expect(await waiting()).toMatchObject([{ content: "Second", paused: expect.stringContaining("You stopped") }]);
    expect(await running()).toEqual([]);

    mocks.auth.mockResolvedValue({ userId: "user_stranger" });
    expect((await now(queuedId)).status).toBe(404);
    mocks.auth.mockResolvedValue({ userId: OWNER });
    expect((await now(queuedId)).status).toBe(200);
    expect(events("message/sent").at(-1)).toMatchObject({ message: "Second" });
    expect(await waiting()).toEqual([]);
    expect((await now(queuedId)).status).toBe(404);
  });

  it("sent from two tabs at once it starts once", async () => {
    await send("First");
    const { queuedId } = await send("Second");
    await stopRun();
    await Promise.all([now(queuedId), now(queuedId)]);
    expect(events("message/sent").map(({ message }) => message)).toEqual(["First", "Second"]);
  });

  it("shows why it still can't go", async () => {
    await send("First");
    const { queuedId } = await send("Second");
    await stopRun();
    vi.stubEnv("OPENROUTER_API_KEY", "");
    const response = await now(queuedId);
    expect(response.ok).toBe(false);
    const { error } = (await response.json()) as { error: string };
    expect(await waiting()).toMatchObject([{ paused: error }]);
    // During a run, that says nothing about what waits for it.
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-dummy");
    await send("Other");
    await send("After other");
    vi.stubEnv("OPENROUTER_API_KEY", "");
    await now(queuedId);
    expect((await waiting()).map(({ paused }) => paused)).toEqual([error, undefined]);
  });
});

describe("a question asked beside the run (ADR 0024)", () => {
  type Body = { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] };
  const ask = (message: string, more: object = {}) => send(message, chatId, { delivery: "aside", ...more });
  /** The first request of a run that has tools. */
  const asked = (outcome: Awaited<ReturnType<typeof run>>) => (outcome.inferenceBodies as Body[]).find(({ tools }) => tools?.length)!;

  it("is answered with read tools only, and the run goes on and reports at its end", async () => {
    await t.run((ctx) => ctx.db.patch("conversations", chatId, { title: "New conversation" }));
    const first = await send("Build a shop");
    const firstEvent = events("message/sent")[0];
    await send("After this");
    const { messageId } = await ask("Which pages are there?", { mode: "swarm" });
    expect(messageId).toBeTruthy();
    expect(events("message/sent").at(-1)).toMatchObject({ message: "Which pages are there?", mode: "plan", ownerId: OWNER });
    expect((await running()).map(({ _id }) => _id)).toEqual([first.messageId, messageId]);

    const outcome = await run([{ data: text("Two so far.") }]);
    const { messages: told, tools } = asked(outcome);
    expect(tools!.map(({ function: { name } }) => name).sort()).toEqual(["listFiles", "readFiles", "scrapeUrls", "searchFiles"]);
    expect(String(told[0].content)).toContain("## Answer beside the work");
    expect(String(told[0].content)).not.toContain("## Ask / Plan mode");
    // It knows what is being worked on, and that this is not done or failed.
    expect(told.slice(1).map(({ content }) => content)).toEqual(["Build a shop", RUNNING_REPLY, "Which pages are there?"]);
    // Neither a checkpoint, a title nor the next message comes of it.
    expect(await t.run((ctx) => ctx.db.query("checkpoints").collect())).toEqual([]);
    expect(sent.mock.calls.map(([event]) => (event as { name: string }).name)).toEqual(["message/sent", "message/sent"]);
    expect((await messages()).at(-1)).toMatchObject({ _id: messageId, content: "Two so far.", status: "completed" });
    expect((await running()).map(({ _id }) => _id)).toEqual([first.messageId]);

    // The run it stood beside has its own request, and starts what waits.
    const { model, message, ...ids } = firstEvent;
    const built = await drive(model as never, answer as never, message as string, ids);
    expect(asked(built).messages.filter(({ role }) => role === "user").map(({ content }) => String(content))).toEqual([expect.stringContaining("Build a shop")]);
    expect(events("message/sent").at(-1)).toMatchObject({ message: "After this" });
    // Which reads the pair like any other.
    const next = asked(await run(answer)).messages.slice(1).map(({ content }) => content);
    expect(next).toEqual(["Build a shop", "Done.", "Which pages are there?", "Two so far.", "After this"]);
  });

  it("still knows the request after many questions", async () => {
    await send("Build a shop");
    for (let i = 0; i < 6; i++) {
      resetRateLimits();
      await ask(`Question ${i}`);
      if (i < 5) await run(answer);
    }
    expect(asked(await run(answer)).messages.slice(1, 3).map(({ content }) => content)).toEqual(["Build a shop", RUNNING_REPLY]);
  });

  it("is refused while another is answered, and leaves nothing behind", async () => {
    await send("First");
    await ask("Why?");
    const response = await sendMessage(post({ conversationId: chatId, message: "And how?", model: MODEL, delivery: "aside" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "already_answering", error: expect.stringContaining("already being written") });
    expect(await messages()).toHaveLength(4);
    expect(await waiting()).toEqual([]);
  });

  it.each([
    ["the model's access", () => vi.stubEnv("OPENROUTER_API_KEY", ""), "Why?", 503],
    ["the credits", async () => {
      vi.stubEnv("CREDIT_LIMITS_ENFORCED", "true");
      await t.run((ctx) => ctx.db.insert("creditAccounts", { userId: OWNER, plan: "free", ...currentUsage(null, Date.now()), periodUsed: 1e6 }));
    }, "Why?", 402],
    ["the rate limit", () => { for (let i = 0; i < 10; i++) checkRateLimit(OWNER, AGENT_MESSAGE_RATE_LIMIT); }, "Why?", 429],
    ["a credential", () => {}, `ghp_${"a1B2".repeat(9)}`, 422],
    ["the owner", () => { mocks.auth.mockResolvedValue({ userId: "user_stranger" }); }, "Why?", 404],
  ])("doesn't get past %s", async (_name, change, message, status) => {
    await send("First");
    await change();
    const response = await sendMessage(post({ conversationId: chatId, message, model: MODEL, delivery: "aside" }));
    expect(response.status).toBe(status);
    expect(await messages()).toHaveLength(2);
  });

  it("ends with the run on Stop, and alone it holds nothing up", async () => {
    const first = await send("First");
    await send("Second");
    const { messageId } = await ask("Why?");
    await stop(post({ projectId, source: "button" }));
    expect(await running()).toEqual([]);
    expect(events("message/cancel").map((data) => data.messageId).sort()).toEqual([first.messageId, messageId].sort());
    expect(await waiting()).toMatchObject([{ content: "Second", paused: expect.stringContaining("You stopped") }]);
  });

  it("stopped just after the run ended, what would start next still pauses", async () => {
    const { messageId } = await send("First");
    await ask("Why?");
    await send("Second");
    await t.run((ctx) => ctx.db.patch("messages", messageId!, { status: "completed" }));
    await stop(post({ projectId, source: "button" }));
    expect(await waiting()).toMatchObject([{ paused: expect.stringContaining("You stopped") }]);
  });
});
