// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MAX_WAIT_MINUTES, MAX_WAITS_PER_OWNER } from "../src/features/conversations/chat-waits";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { deleteProjectBatch } from "./projectCascade";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const SHA = "a".repeat(40);

const setup = () => convexTest(schema, modules);
let t: ReturnType<typeof setup>;
let projectId: Id<"projects">;
let conversationId: Id<"conversations">;
let messageId: Id<"messages">;

const as = (subject: string) => t.withIdentity({ subject });
type Start = { kind?: "publish" | "github_checks" | "bot_event"; bot?: string; minutes?: number; messageId?: Id<"messages"> };
const start = (more: Start = {}) =>
  t.mutation(api.chatWaits.start, { internalKey, messageId, kind: "github_checks", bot: "", minutes: 60, ...more });
const started = async (more: Start = {}) => {
  const wait = await start(more);
  if ("refused" in wait) throw new Error(wait.refused);
  return wait.waitId;
};
const end = (waitId: Id<"chatWaits">, report: string, url?: string) => t.mutation(api.chatWaits.end, { internalKey, waitId, report, url });
const list = (subject = ALICE) => as(subject).query(api.chatWaits.list, { conversationId });
const look = (waitId: Id<"chatWaits">) => t.query(api.chatWaits.forLook, { internalKey, waitId });
const patchProject = (change: Partial<Doc<"projects">>) => t.run((ctx) => ctx.db.patch("projects", projectId, change));
const site = (state: Doc<"hostedSites">["state"]) => t.run((ctx) =>
  ctx.db.insert("hostedSites", { projectId, accountId: "a", attemptId: "1", state, startedAt: 1, sendsSecrets: false }));
const reply = () => t.run((ctx) =>
  ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "I'll tell you.", status: "processing" }));
const addBot = (name: string) => t.run(async (ctx) => {
  const botId = await ctx.db.insert("bots", {
    projectId, ownerId: ALICE, name, instructions: "Tidy up", model: { modelId: "auto" }, toolNames: [], skillKeys: [],
    connectionIds: [], creditsPerRun: 5, creditsPerDay: 50, enabled: true, consecutiveFailures: 0, updatedAt: 1,
  });
  await ctx.db.insert("botHooks", { botId, projectId, ownerId: ALICE, check: { kind: "bearer", secretHash: "h" }, secretAt: 1 });
  return botId;
});

beforeEach(async () => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.stubEnv("BOTS_ENABLED", "true");
  t = setup();
  await t.run(async (ctx) => {
    projectId = await ctx.db.insert("projects", {
      name: "App", ownerId: ALICE, updatedAt: 1, githubSync: { repo: "alice/app", branch: "main", lastSyncedSha: SHA, lastSyncedAt: 1 },
    });
    conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
  });
  messageId = await reply();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test("a wait is on the project's own commit, starts once per reply and reports once", async () => {
  const [a, b] = await Promise.all([started(), started()]);
  expect(b).toBe(a);
  expect(await look(a)).toMatchObject({ projectId, ownerId: ALICE, target: { kind: "github_checks", repo: "alice/app", sha: SHA } });
  expect(await list()).toMatchObject([{ status: "waiting", waitsFor: "GitHub's checks of alice/app, commit aaaaaaa" }]);

  await end(a, "GitHub's checks passed (3).", "https://github.com/alice/app");
  await end(a, "Again.");
  expect(await list()).toMatchObject([{ status: "reported", report: "GitHub's checks passed (3).", url: "https://github.com/alice/app" }]);
  expect(await look(a)).toBeNull();
});

test("only a web address becomes a link", async () => {
  await end(await started(), "Done.", "javascript:alert(1)");
  expect((await list())[0].url).toBeUndefined();
});

test("another user can't see or close a wait, and the server's functions need the internal key", async () => {
  const waitId = await started();
  await expect(list(BOB)).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  await expect(as(BOB).mutation(api.chatWaits.close, { waitId })).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  await expect(t.mutation(api.chatWaits.close, { waitId })).rejects.toThrow();
  const wrong = { internalKey: "wrong" };
  await expect(t.query(api.chatWaits.kinds, { ...wrong, projectId })).rejects.toThrow();
  await expect(t.query(api.chatWaits.forLook, { ...wrong, waitId })).rejects.toThrow();
  await expect(t.mutation(api.chatWaits.end, { ...wrong, waitId, report: "x" })).rejects.toThrow();
  await expect(t.mutation(api.chatWaits.start, { ...wrong, messageId, kind: "publish", bot: "", minutes: 1 })).rejects.toThrow();
});

test("the owner stops a wait, which then reports nothing, and puts a report away", async () => {
  const waitId = await started();
  await as(ALICE).mutation(api.chatWaits.close, { waitId });
  await end(waitId, "Too late.");
  expect(await list()).toEqual([]);
  expect(await t.run((ctx) => ctx.db.get("chatWaits", waitId))).toMatchObject({ status: "stopped" });

  const second = await started();
  await end(second, "Done.");
  await as(ALICE).mutation(api.chatWaits.close, { waitId: second });
  expect(await list()).toEqual([]);
});

test("a later run reads the report as part of the reply that promised it, also once it is closed", async () => {
  const waitId = await started();
  const read = async () => (await t.query(api.system.getRecentMessages, { internalKey, conversationId })).map(({ content }) => content);
  expect(await read()).toEqual(["I'll tell you."]);
  await end(waitId, "GitHub's checks passed (3).");
  await as(ALICE).mutation(api.chatWaits.close, { waitId });
  expect(await read()).toEqual([
    "I'll tell you.\n\n(Waited for GitHub's checks of alice/app, commit aaaaaaa. Reported later: GitHub's checks passed (3).)",
  ]);
});

test("says why there is nothing to wait for", async () => {
  expect(await start({ minutes: MAX_WAIT_MINUTES + 1 })).toMatchObject({ refused: expect.stringContaining("minutes") });
  expect(await start({ minutes: NaN })).toMatchObject({ refused: expect.stringContaining("minutes") });
  expect(await start({ kind: "publish" })).toEqual({ refused: "This project was never published." });
  await site("ready");
  expect(await start({ kind: "publish" })).toEqual({ refused: "Nothing is being published now. The last publish is ready." });
  await patchProject({ githubSync: undefined });
  expect(await start()).toEqual({ refused: "This project isn't linked to a GitHub repository." });
  expect(await start({ kind: "bot_event" })).toEqual({ refused: "No bot of this project has a web address." });
});

test("no wait starts from a run that is over or a bot's run", async () => {
  const refused = { refused: "This run can't wait for anything." };
  await t.run((ctx) => ctx.db.patch("messages", messageId, { status: "cancelled" }));
  expect(await start()).toEqual(refused);
  const botId = await addBot("Tidy");
  messageId = await reply();
  await t.run((ctx) => ctx.db.patch("conversations", conversationId, { botId }));
  expect(await start()).toEqual(refused);
});

test("few waits go on at a time for one owner", async () => {
  for (let count = 0; count < MAX_WAITS_PER_OWNER; count += 1) await started({ messageId: await reply() });
  expect(await start({ messageId: await reply() })).toMatchObject({ refused: expect.stringContaining("At most") });
  await as(ALICE).mutation(api.chatWaits.close, { waitId: (await list())[0]._id });
  await started({ messageId: await reply() });
});

test("a wait past its time takes no place", async () => {
  for (let count = 0; count < MAX_WAITS_PER_OWNER; count += 1) await started({ messageId: await reply() });
  await t.run((ctx) => ctx.db.query("chatWaits").first().then((wait) => ctx.db.patch("chatWaits", wait!._id, { until: Date.now() - 1 })));
  await started({ messageId: await reply() });
  expect(await start({ messageId: await reply() })).toMatchObject({ refused: expect.stringContaining("At most") });
});

test("what can be waited for follows the project, and a bot's address only while bots are on", async () => {
  const kinds = () => t.query(api.chatWaits.kinds, { internalKey, projectId });
  expect(await kinds()).toEqual({ publish: false, githubChecks: true, bots: [] });
  await site("building");
  const botId = await addBot("Tidy");
  expect(await kinds()).toEqual({ publish: true, githubChecks: true, bots: ["Tidy"] });
  await started({ kind: "publish" });

  // The only one needs no name; of two the model has to say which.
  const waitId = await started({ kind: "bot_event" });
  await addBot("Guard");
  expect(await start({ kind: "bot_event" })).toEqual({ refused: "Name one of these bots: Tidy, Guard." });
  expect((await look(waitId))!.eventCame).toBe(false);
  await t.run((ctx) => ctx.db.insert("botEvents", { botId, projectId, ownerId: ALICE, key: "k", hasId: true, body: "x", status: "waiting" }));
  expect((await look(waitId))!.eventCame).toBe(true);
  // One that came before the wait is not news.
  const later = await started({ kind: "bot_event", bot: "Tidy", messageId: await reply() });
  expect((await look(later))!.eventCame).toBe(false);

  vi.stubEnv("BOTS_ENABLED", "");
  expect((await kinds()).bots).toEqual([]);
});

test.each([
  { name: "the bot", remove: (botId: Id<"bots">) => t.mutation(api.bots.remove, { internalKey, ownerId: ALICE, botId }) },
  { name: "its web address", remove: (botId: Id<"bots">) => as(ALICE).mutation(api.botEvents.removeHook, { botId }) },
])("a wait for a bot's event has nothing to wait for once $name is deleted", async ({ remove }) => {
  const botId = await addBot("Tidy");
  const waitId = await started({ kind: "bot_event" });
  expect(await look(waitId)).toMatchObject({ gone: false });
  await remove(botId);
  expect(await look(waitId)).toMatchObject({ gone: true });
});

test.each([
  { name: "one that wants finished", finished: true, kinds: ["waitOver"] },
  { name: "one that doesn't", finished: false, kinds: [] },
])("alerts a device once: $name", async ({ finished, kinds }) => {
  vi.useFakeTimers();
  vi.stubEnv("WEB_PUSH_PUBLIC_KEY", `BA${"A".repeat(85)}`);
  vi.stubEnv("WEB_PUSH_PRIVATE_KEY", "A".repeat(43));
  await t.run((ctx) => ctx.db.insert("pushSubscriptions", {
    userId: ALICE, endpoint: "https://fcm.googleapis.com/fcm/send/a", p256dh: "p", auth: "a", updatedAt: 1, needsYou: true, finished, failed: true,
  }));
  const stopped = await started();
  await as(ALICE).mutation(api.chatWaits.close, { waitId: stopped });
  await end(stopped, "Too late.");
  const waitId = await started();
  await end(waitId, "Done.");
  await end(waitId, "Again.");
  const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
  expect(jobs.map(({ args }) => args[0].kind)).toEqual(kinds);
});

test("goes with a deleted project", async () => {
  await started();
  await t.run(async (ctx) => {
    while (!(await deleteProjectBatch(ctx, projectId)));
  });
  expect(await t.run((ctx) => ctx.db.query("chatWaits").collect())).toEqual([]);
});
