/// <reference types="vite/client" />
/**
 * A swarm's main agent while its helpers work (ADR 0027): the real run under the driver, against the
 * real Convex functions. The helpers are the test's: `idle` says what happens while the run waits.
 */

import { getFunctionName } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const client = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({ convex: client }));
// Small enough to reach, larger than any other test here needs.
vi.mock("./constants", async (original) => ({ ...(await original<object>()), MAX_SWARM_TALK_TURNS: 4 }));

import { PRICED_CATALOG } from "@/features/ai-providers/server/active-platform.mock";
import { inngest } from "@/inngest/client";
import { api, internal } from "../../../../convex/_generated/api";
import schema from "../../../../convex/schema";
import { SWARM_NEWS_EVENT, wakeSwarm } from "../server/swarm-news";
import { SUBORCH_TIMEOUT_MS, WORKER_TIMEOUT_MS } from "../swarm";
import { HELPER_NEWS_NOTE, INTEGRATE_NOTE, MAX_SWARM_TALK_TURNS, STEER_NOTE } from "./constants";
import { HELPERS_AT_WORK_REFUSAL } from "./lib/json-args";
import { SWARM_WAIT_MS } from "./lib/swarm-helpers";
import { type Inference, drive, text, toolCall } from "./process-message.driver";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const OWNER = "user_alice";
const internalKey = "ik";
const REQUEST = "Build a pizzeria site with home, menu, about and contact pages";
const PLAN = {
  tasks: [
    { id: "pages", title: "Pages", brief: "Build the home page.", ownedPaths: ["src/pages/"] },
    { id: "nav", title: "Navigation", brief: "Build the nav bar.", ownedPaths: ["src/components/nav.tsx"] },
  ],
};
const usage = { prompt_tokens: 1_000, completion_tokens: 1_000 };
const say = (words: string): Inference => ({ data: { ...text(words), usage } });
const call = (name: string, args?: Record<string, unknown>): Inference => ({ data: { ...toolCall(name, args), usage } });
const write = (path: string) => call("writeFiles", { files: [{ path, content: `export const at = "${path}";\n` }] });
const START = [call("delegateTasks", PLAN), say("I started two helpers.")];
const END = [call("checkBuild"), say("The site is done.")];

type Sent = Array<{ id?: string; name: string; data: Record<string, unknown> }>;

const setup = async (settings: { platformMaxDepth?: number } = {}) => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: OWNER, updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Pizzeria", updatedAt: 1 });
    await ctx.db.insert("messages", { projectId, conversationId, role: "user", content: REQUEST, mode: "swarm" });
    const messageId = await ctx.db.insert("messages", {
      projectId, conversationId, role: "assistant", content: "", status: "processing", mode: "swarm",
      runModel: { modelId: "x-ai/grok-4.7", label: "Grok" },
    });
    return { projectId, conversationId, messageId };
  });
  client.query.mockImplementation((ref, args) => {
    const name = getFunctionName(ref);
    if (name === "platformCatalog:getForServer") return Promise.resolve(PRICED_CATALOG);
    if (name === "swarm:getSwarmSettings") return Promise.resolve({ enabled: true, platformMaxDepth: settings.platformMaxDepth ?? 1 });
    return t.query(ref, args);
  });
  client.mutation.mockImplementation((ref, args) => t.mutation(ref, args));

  const sent: Sent = [];
  vi.spyOn(inngest, "send").mockImplementation(async (events) => {
    // Inngest takes one event of an id once.
    for (const event of [events].flat() as Sent) if (!event.id || !sent.some(({ id }) => id === event.id)) sent.push(event);
    return { ids: [] };
  });
  const eventsOf = (name: string) => sent.filter((event) => event.name === name).map(({ data }) => data);

  const tasks = () => t.run((ctx) => ctx.db.query("agentTasks").collect());
  const taskId = async (id: string) => (await tasks()).find((task) => task.taskId === id)!._id;
  /** A helper ends, as `swarmWorker` does it. */
  const finish = async (id: string, end: Partial<{ status: "done" | "error"; summary: string; error: string; writtenPaths: string[]; unfinished: boolean }> = {}) => {
    await t.mutation(api.agentTasks.finishTask, {
      internalKey, agentTaskId: await taskId(id), status: "done", summary: `Built ${id}.`, writtenPaths: [`src/${id}.tsx`], ...end,
    });
    await wakeSwarm(ids.messageId);
  };
  /** A helper asks the main agent, as `messageOrchestrator` does it. */
  const fromHelper = async (id: string, words: string) => {
    const sentAs = await t.mutation(api.helperMessages.toMain, { internalKey, agentTaskId: await taskId(id), text: words, asks: true });
    if (sentAs === "sent") await wakeSwarm(ids.messageId);
    return sentAs;
  };
  /** The user writes into the run, as `sendMessage` does it. */
  const write = async (content: string) => {
    const result = await t.mutation(api.messageQueue.send, {
      internalKey, ownerId: OWNER, conversationId: ids.conversationId, content, steer: true,
    });
    if (result.state === "queued" && result.wakes) await wakeSwarm(result.wakes);
  };
  const asOwner = t.withIdentity({ subject: OWNER });
  const reply = () => t.run((ctx) => ctx.db.get("messages", ids.messageId));
  const items = async () => (await reply())!.steps?.filter(({ words }) => words).map(({ text }) => text);

  let idles = 0;
  /** `idle`: what happens in each wait that nothing has ended yet, in order; then only time passes. */
  const run = (inferences: Inference[], idle: Array<() => unknown> = [], options: Parameters<typeof drive>[4] = {}) =>
    drive({ modelId: "x-ai/grok-4.7" }, inferences, REQUEST, { ...ids, mode: "swarm", ownerId: OWNER }, {
      waits: { sent, idle: async () => { await (idle[idles++] ?? minute)(); } }, ...options,
    });
  return { t, ids, asOwner, sent, eventsOf, tasks, taskId, finish, fromHelper, write, reply, items, run, idles: () => idles };
};

interface ChatBody { messages: Array<{ role: string; content: unknown }> }
/** What was new to the model in each of its calls: the last message of each. */
const asked = (bodies: unknown[]) => (bodies as ChatBody[]).map(({ messages }) => String(messages.at(-1)!.content));
const results = (bodies: unknown[]) => (bodies as ChatBody[]).at(-1)!.messages.filter(({ role }) => role === "tool")
  .map(({ content }) => String((JSON.parse(String(content)) as { data: unknown }).data));
const minute = () => vi.setSystemTime(Date.now() + SWARM_WAIT_MS);

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.stubEnv("CREDIT_LIMITS_ENFORCED", "");
  vi.stubEnv("E2B_API_KEY", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// A turn is some ten steps, and each step replays the whole run against convex-test.
describe("a swarm's main agent while its helpers work", { timeout: 30_000 }, () => {
  it("answers the user while every helper is busy, then reads each report and checks the build once", async () => {
    const swarm = await setup();
    let openAtAnswer: number | undefined;
    const outcome = await swarm.run([
      ...START, say("Yes, there will be a dark mode."), say("The pages are done, the navigation is still being built."), ...END,
    ], [
      () => swarm.write("Will it have a dark mode?"),
      async () => {
        openAtAnswer = (await swarm.tasks()).filter(({ status }) => status === "queued" || status === "running").length;
        await swarm.finish("pages");
      },
      () => swarm.finish("nav"),
    ]);

    expect(outcome.finalType).toBe("function-resolved");
    const news = asked(outcome.inferenceBodies);
    expect(news).toHaveLength(6);
    expect(news[2]).toBe(`${STEER_NOTE}\n\nWill it have a dark mode?`);
    expect(openAtAnswer).toBe(2);
    expect(news[3]).toContain("## pages: Pages (done)");
    expect(news[3]).toContain("- nav: Navigation: src/components/nav.tsx");
    expect(news[4]).toContain("## nav: Navigation (done)");
    expect(news[4]).toContain(INTEGRATE_NOTE);
    // What each turn said and what became of each helper are in the chat, in their order.
    expect(await swarm.items()).toEqual([
      "I started two helpers.", "Yes, there will be a dark mode.", "Pages finished",
      "The pages are done, the navigation is still being built.", "Navigation finished",
    ]);
    const steps = (await swarm.reply())!.steps!;
    expect(steps.find(({ text }) => text === "Pages finished")?.agentTaskId).toBe(await swarm.taskId("pages"));
    expect(steps.filter(({ tool }) => tool === "checkBuild")).toHaveLength(1);
    expect(await swarm.reply()).toMatchObject({ status: "completed", content: expect.stringContaining("The site is done.") });
  });

  it("reads news whose event came before the wait, and not twice", async () => {
    const swarm = await setup();
    const mutation = client.mutation.getMockImplementation()!;
    let told = false;
    client.mutation.mockImplementation(async (ref, args) => {
      const result = await mutation(ref, args);
      // While the model says that it started them.
      if (getFunctionName(ref) === "credits:startModelCall" && !told && (await swarm.tasks()).length > 0) {
        told = true;
        await swarm.finish("pages");
      }
      return result;
    });
    const outcome = await swarm.run([...START, say("Pages are done."), ...END], [() => swarm.finish("nav")]);

    expect(outcome.finalType).toBe("function-resolved");
    const news = asked(outcome.inferenceBodies);
    expect(news).toHaveLength(5);
    expect(news[2]).toContain("## pages: Pages (done)");
    expect(news[3]).not.toContain("## pages");
    // Nothing had to happen, or time to pass, for the first.
    expect(swarm.idles()).toBe(1);
  });

  it("finds news whose event was lost when the wait ends by itself", async () => {
    const swarm = await setup();
    const outcome = await swarm.run([...START, ...END], [async () => {
      for (const id of ["pages", "nav"]) await swarm.finish(id);
      swarm.sent.splice(0, Infinity, ...swarm.sent.filter(({ name }) => name !== SWARM_NEWS_EVENT));
      minute();
    }]);
    expect(outcome.finalType).toBe("function-resolved");
    expect(asked(outcome.inferenceBodies)[2]).toContain(INTEGRATE_NOTE);
  });

  it("reads two reports that came at once in one turn, whatever number of events they sent", async () => {
    const swarm = await setup();
    const outcome = await swarm.run([...START, ...END], [async () => {
      await Promise.all([swarm.finish("pages"), swarm.finish("nav")]);
      // A retried step tells it again.
      await swarm.finish("nav", { summary: "Something else." });
      for (let i = 0; i < 3; i += 1) await wakeSwarm(swarm.ids.messageId);
    }]);

    const news = asked(outcome.inferenceBodies);
    expect(news).toHaveLength(4);
    expect(news[2]).toContain("## pages: Pages (done)");
    expect(news[2]).toContain("Built nav.");
    expect(news[2]).not.toContain("Something else.");
    expect(news[2].split(HELPER_NEWS_NOTE)).toHaveLength(2);
  });

  it("goes on after one helper failed and one ran out of time, which it ends", async () => {
    const swarm = await setup();
    const outcome = await swarm.run([...START, say("The pages failed."), write("src/components/nav.tsx"), ...END], [
      () => swarm.finish("pages", { status: "error", summary: undefined, error: "The worker could not finish this task.", writtenPaths: undefined }),
      () => vi.setSystemTime(Date.now() + WORKER_TIMEOUT_MS + 1),
    ]);

    expect(outcome.finalType).toBe("function-resolved");
    const news = asked(outcome.inferenceBodies);
    expect(news[2]).toContain("## pages: Pages (failed)\nThe worker could not finish this task.\nFinish it yourself; it owned src/pages.");
    expect(news[3]).toContain("## nav: Navigation (failed)\nThe worker failed or timed out.");
    expect(news[3]).toContain("Error: No worker wrote any files");
    expect(swarm.eventsOf("agent-task/cancel")).toEqual([{ agentTaskId: await swarm.taskId("nav") }]);
    // Its files are the main agent's own now.
    expect(results(outcome.inferenceBodies)[1]).not.toMatch(/^Error/);
    expect(await swarm.items()).toContain("Navigation failed");
  });

  it("leaves a stopped helper's files alone until it has ended, and doesn't finish them", async () => {
    const swarm = await setup();
    const outcome = await swarm.run([...START, say("Pages are done."), write("src/components/nav.tsx"), say("It has to end first."), ...END], [
      async () => {
        await swarm.asOwner.mutation(api.agentTasks.stopTask, { agentTaskId: await swarm.taskId("nav") });
        await swarm.finish("pages");
      },
      () => swarm.write("Add a footer to the navigation"),
      // Its last step was still running when the user stopped it.
      () => swarm.finish("nav", { summary: "Unfinished", writtenPaths: ["src/components/nav.tsx"] }),
    ]);

    expect(outcome.finalType).toBe("function-resolved");
    const news = asked(outcome.inferenceBodies);
    expect(news[2]).toContain("- nav: Navigation: src/components/nav.tsx");
    expect(results(outcome.inferenceBodies)[1]).toMatch(new RegExp(`^${HELPERS_AT_WORK_REFUSAL} "Navigation" still writes`));
    expect(news[5]).toContain("## nav: Navigation (stopped by the user)\nFiles written: src/components/nav.tsx\n");
    expect(await swarm.items()).toContain("Navigation stopped");
  });

  it("answers a helper's question while it works, and says it in one turn", async () => {
    const swarm = await setup();
    const answer = { choices: [{ message: { ...toolCall("messageHelper", { helper: "nav", message: "No, set the name in type." }).choices[0].message, content: "I told the navigation to set the name in type." } }], usage };
    const outcome = await swarm.run([...START, { data: answer }, say("The pages are done."), ...END], [
      () => swarm.fromHelper("nav", "Is there a logo?"),
      async () => {
        // The question cost one turn: the main agent waits again.
        expect(await swarm.t.mutation(api.helperMessages.readByHelper, { internalKey, agentTaskId: await swarm.taskId("nav"), turn: 3 })).toEqual(["No, set the name in type."]);
        await swarm.finish("pages");
      },
      () => swarm.finish("nav"),
    ]);

    expect(outcome.finalType).toBe("function-resolved");
    const news = asked(outcome.inferenceBodies);
    expect(news[2]).toMatch(new RegExp(`^${HELPER_NEWS_NOTE.replace(/[[\]().]/g, "\\$&")}\n\n## nav: Navigation asks\nIs there a logo\\?\n\n`));
    expect(news[3]).toContain("## pages: Pages (done)");
    expect(outcome.inferenceBodies).toHaveLength(6);
    expect(await swarm.items()).toEqual(expect.arrayContaining(["Navigation asks: Is there a logo?", "To Navigation: No, set the name in type.", "I told the navigation to set the name in type."]));
  });

  it("takes one turn for all that helpers wrote meanwhile, however often they try", async () => {
    const swarm = await setup();
    const sentAs: string[] = [];
    const outcome = await swarm.run([...START, say("Blue, and no logo."), ...END], [
      async () => {
        for (const id of ["pages", "nav"]) {
          for (const words of ["Which blue?", "Is there a logo?", "Is there a logo?", "And a footer?", "Hello?"]) sentAs.push(await swarm.fromHelper(id, words));
        }
      },
      async () => {
        await swarm.finish("pages");
        await swarm.finish("nav");
      },
    ]);

    expect(outcome.finalType).toBe("function-resolved");
    // The third is a repeat of the second, and is stored once.
    expect(sentAs).toEqual(["pages", "nav"].flatMap(() => ["sent", "sent", "sent", "full", "full"]));
    expect(asked(outcome.inferenceBodies)[2].match(/^## .* asks$/gm)).toEqual([
      "## pages: Pages asks", "## pages: Pages asks", "## nav: Navigation asks", "## nav: Navigation asks",
    ]);
    expect(outcome.inferenceBodies).toHaveLength(START.length + 1 + END.length);
  });

  it("does what a helper no longer read itself, and is told when a helper can't be reached", async () => {
    const swarm = await setup();
    const outcome = await swarm.run([
      ...START,
      call("messageHelper", { helper: "nav", message: "Make it blue." }), say("The navigation gets blue."),
      call("messageHelper", { helper: "nav", message: "And round." }), call("messageHelper", { helper: "menu", message: "Hi" }), say("I do it myself."),
      ...END,
    ], [() => swarm.write("A blue navigation, please"), () => swarm.finish("nav"), () => swarm.finish("pages")]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(asked(outcome.inferenceBodies)[4]).toContain("It ended before it read what you wrote to it, so do this yourself:\n- Make it blue.");
    const answers = results(outcome.inferenceBodies);
    expect(answers[1]).toMatch(/^Sent\./);
    expect(answers[2]).toMatch(/^Error: nav works no more/);
    expect(answers[3]).toMatch(/^Error: No helper has the id "menu"/);
  });

  it("stops a helper itself, and has its files once it has ended", async () => {
    const swarm = await setup();
    const outcome = await swarm.run([
      ...START, call("stopHelper", { helper: "nav" }), write("src/components/nav.tsx"), say("I stopped the navigation."),
      write("src/components/nav.tsx"), say("I wrote a small one."), ...END,
    ], [() => swarm.write("No navigation, just a title"), () => swarm.finish("nav", { summary: "Unfinished", writtenPaths: [] }), () => swarm.finish("pages")]);

    expect(outcome.finalType).toBe("function-resolved");
    const answers = results(outcome.inferenceBodies);
    expect(answers[1]).toMatch(/^Stopping nav\./);
    expect(answers[2]).toMatch(new RegExp(`^${HELPERS_AT_WORK_REFUSAL}`));
    expect(asked(outcome.inferenceBodies)[5]).toContain("## nav: Navigation (stopped by you)\n");
    expect(answers[3]).not.toMatch(/^Error/);
  });

  it("writes no file of a helper at work, and builds nothing, until it has reported", async () => {
    const swarm = await setup();
    const page = "src/pages/home.tsx";
    const outcome = await swarm.run([
      call("delegateTasks", PLAN),
      write(page), write("src/index.css"), call("deleteFiles", { paths: ["src"] }), write("src/index.css"),
      call("renameFile", { path: page, newName: "start.tsx" }), call("listFiles"), call("checkBuild"), say("I started two helpers."),
      write(page), say("Changed the page."),
      ...END,
    ], [() => swarm.finish("pages"), () => swarm.finish("nav")]);

    expect(outcome.finalType).toBe("function-resolved");
    const [, own, shared, folder, , renamed, , check, later, lastCheck] = results(outcome.inferenceBodies);
    for (const refused of [own, folder, renamed, check]) expect(refused).toMatch(new RegExp(`^${HELPERS_AT_WORK_REFUSAL}`));
    for (const done of [shared, later, lastCheck]) expect(done).not.toMatch(new RegExp(`^${HELPERS_AT_WORK_REFUSAL}`));
    const files = (await swarm.t.run((ctx) => ctx.db.query("files").collect())).map(({ name }) => name);
    expect(files).toEqual(expect.arrayContaining(["index.css", "home.tsx"]));
  });

  it("waits instead of asking a model again that keeps trying what it may not do yet, and isn't stuck", async () => {
    const swarm = await setup();
    const page = write("src/pages/home.tsx");
    const outcome = await swarm.run([call("delegateTasks", PLAN), page, page, page, page, page, ...END], [
      () => swarm.write("Make the title bigger"), () => swarm.finish("pages"), () => swarm.finish("nav"),
    ]);

    expect(outcome.finalType).toBe("function-resolved");
    const tried = results(outcome.inferenceBodies).slice(1, 6);
    expect(tried.map((result) => result.startsWith(HELPERS_AT_WORK_REFUSAL))).toEqual([true, true, true, false, false]);
    expect((await swarm.reply())!.stuck).toBeUndefined();
  });

  it("ends without another model call when the user stops the run while it waits", async () => {
    const swarm = await setup();
    let stopped = false;
    const outcome = await swarm.run([...START, say("Never said.")], [() => { stopped = true; }], { cancelWhen: () => stopped });
    expect(outcome.finalType).toBe("cancelled");
    expect(outcome.inferenceBodies).toHaveLength(2);
  });

  it("ends the same way when the stop's event was lost", async () => {
    const swarm = await setup();
    const outcome = await swarm.run([...START, say("Never said.")], [async () => {
      await swarm.t.mutation(api.system.updateMessageStatus, { internalKey, messageId: swarm.ids.messageId, status: "cancelled" });
      minute();
    }]);
    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: false } });
    expect(outcome.inferenceBodies).toHaveLength(2);
    expect(await swarm.reply()).toMatchObject({ status: "cancelled" });
  });

  it("waits a sub-orchestrator's whole time alive, without a model call or a charge", async () => {
    vi.stubEnv("SWARM_PLATFORM_MAX_DEPTH", "2");
    const swarm = await setup({ platformMaxDepth: 2 });
    const plan = { tasks: [{ ...PLAN.tasks[0], role: "sub-orchestrator" }, { ...PLAN.tasks[1], role: "sub-orchestrator" }] };
    const quiet = Array.from({ length: SUBORCH_TIMEOUT_MS / SWARM_WAIT_MS - 1 }, () => async () => {
      minute();
      await swarm.t.mutation(internal.maintenance.failLostMessageRuns, {});
    });
    const outcome = await swarm.run([call("delegateTasks", plan), START[1], ...END], [...quiet, async () => {
      await swarm.finish("pages");
      await swarm.finish("nav");
    }]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(swarm.idles()).toBe(quiet.length + 1);
    expect(outcome.inferenceBodies).toHaveLength(4);
    // Four calls, no more and none twice.
    expect(await swarm.t.run((ctx) => ctx.db.query("creditLedger").collect())).toMatchObject([{ inputTokens: 4_000, outputTokens: 4_000 }]);
    expect(await swarm.t.run((ctx) => ctx.db.query("openModelCalls").collect())).toEqual([]);
    expect(await swarm.reply()).toMatchObject({ status: "completed", content: expect.stringContaining("The site is done.") });
  });

  it("goes on from its stored steps on a replay: starts no helper, asks no model and tells nothing twice", async () => {
    const swarm = await setup();
    let paused = false;
    const inferences = [...START, say("Pages are done."), ...END];
    const first = await swarm.run(inferences, [() => swarm.finish("pages"), () => { paused = true; }], { cancelWhen: () => paused });
    expect(first.inferenceBodies).toHaveLength(3);

    await swarm.finish("nav");
    const second = await swarm.run(inferences.slice(3), [], { initialStepState: first.stepState });
    expect(second.finalType).toBe("function-resolved");
    expect(second.inferenceBodies).toHaveLength(2);
    expect(asked(second.inferenceBodies)[0]).toContain("## nav: Navigation (done)");
    expect(swarm.eventsOf("agent-task/run")).toHaveLength(2);
    expect((await swarm.items())!.filter((item) => item === "Pages are done.")).toHaveLength(1);
  });

  it("is woken only by the last report once it has talked enough", async () => {
    const swarm = await setup();
    const chat = Array.from({ length: MAX_SWARM_TALK_TURNS }, (_, i) => () => swarm.write(`Question ${i}`));
    const outcome = await swarm.run([
      ...START, ...chat.slice(1).map(() => say("An answer.")), ...END,
    ], [...chat, () => swarm.finish("pages"), () => swarm.finish("nav")]);

    expect(outcome.finalType).toBe("function-resolved");
    const last = JSON.stringify((outcome.inferenceBodies as ChatBody[])[MAX_SWARM_TALK_TURNS + 1].messages);
    // The message that found it silent is answered with the reports, not lost.
    expect(last).toContain(`Question ${MAX_SWARM_TALK_TURNS - 1}`);
    expect(last).toContain("## pages: Pages (done)");
    expect(last).toContain(INTEGRATE_NOTE);
    expect(outcome.inferenceBodies).toHaveLength(MAX_SWARM_TALK_TURNS + 3);
  });

  it("counts the turns that helpers' messages cost towards the same limit, and loses none after it", async () => {
    const swarm = await setup();
    const chat = ["pages", "nav"].flatMap((id) => [1, 2].map((n) => () => swarm.fromHelper(id, `Question ${n} of ${id}`)));
    expect(chat).toHaveLength(MAX_SWARM_TALK_TURNS);
    const outcome = await swarm.run([
      ...START, ...chat.slice(1).map(() => say("An answer.")), ...END,
    ], [...chat, () => swarm.finish("pages"), () => swarm.finish("nav")]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(MAX_SWARM_TALK_TURNS + 3);
    const last = asked(outcome.inferenceBodies)[MAX_SWARM_TALK_TURNS + 1];
    expect(last).toContain("Question 2 of nav");
    expect(last).toContain("## pages: Pages (done)");
  });

  it("records what the provider read from its cache in the turns after a wait, on the run's own row", async () => {
    const swarm = await setup();
    /** As OpenRouter answers for a Claude model. */
    const cached = (inference: Inference, cached_tokens: number, cache_write_tokens: number): Inference => ({
      data: { ...("data" in inference ? inference.data as object : {}), model: "anthropic/claude-sonnet-5.5", usage: { ...usage, prompt_tokens_details: { cached_tokens, cache_write_tokens } } },
    });
    await swarm.run([
      cached(START[0], 0, 1_000), cached(START[1], 900, 100),
      // The first wait was short, the second outlasted the cache.
      cached(say("No logo."), 800, 200), cached(say("The pages are done."), 0, 1_000),
      cached(END[0], 900, 100), cached(END[1], 900, 100),
    ], [() => swarm.fromHelper("nav", "Is there a logo?"), () => swarm.finish("pages"), () => swarm.finish("nav")]);

    expect(await swarm.t.run((ctx) => ctx.db.query("creditLedger").collect()))
      .toMatchObject([{ inputTokens: 6_000, cacheReadTokens: 3_500, cacheWriteTokens: 2_500 }]);
  });
});
