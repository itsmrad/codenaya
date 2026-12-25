// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { CODE_TTL_MS, REPLY_WINDOW_MS } from "../src/features/chat-apps/limits";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const [ALICE, BOB] = ["user_alice", "user_bob"];
const NOW = Date.UTC(2026, 11, 24, 12);
const SLACK = { teamId: "T1", slackUserId: "U1" };
const NAMES = { teamName: "acme", slackUserName: "alice" };
const RESPONSE_URL = "https://hooks.slack.com/commands/T1/1/secret";

const setup = () => convexTest(schema, modules);
let t: ReturnType<typeof setup>;
let projectId: Id<"projects">;
let bobsProjectId: Id<"projects">;
const fetchMock = vi.fn();

const as = (subject: string) => t.withIdentity({ subject });
const newProject = (ownerId: string) => t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 1 }));
const saveCode = (userId: string, codeHash: string) => t.mutation(api.chatApps.saveCode, { internalKey, userId, codeHash });
const connect = (codeHash: string, who = SLACK) => t.mutation(api.chatApps.connect, { internalKey, codeHash, ...who, ...NAMES });
const claim = (requestHash: string, who = SLACK) =>
  t.mutation(api.chatApps.claim, { internalKey, requestHash, ...who, responseUrl: RESPONSE_URL, appUrl: "https://app.example.com" });
const claimed = async (requestHash: string) => {
  const result = await claim(requestHash);
  if (result.state !== "claimed") throw new Error(result.state);
  return result;
};
const giveBack = (conversationId: Id<"conversations">) => t.mutation(api.chatApps.giveBack, { internalKey, conversationId });
const links = () => t.run((ctx) => ctx.db.query("chatAppLinks").collect());
const requests = () => t.run((ctx) => ctx.db.query("chatAppRequests").collect());
/** Alice, connected and with a project, like after the settings card. */
const connected = async () => {
  await saveCode(ALICE, "code");
  expect(await connect("code")).toBe(true);
  await as(ALICE).mutation(api.chatApps.update, { projectId });
};
const addReply = (conversationId: Id<"conversations">, fields: Partial<Doc<"messages">> = {}) =>
  t.run((ctx) => ctx.db.insert("messages", {
    conversationId, projectId, role: "assistant", content: "", status: "processing", ...fields,
  }));
const end = (messageId: Id<"messages">, content: string) =>
  t.mutation(api.system.updateMessageContent, { internalKey, messageId, content });
/** Runs what is due now, but not the deletion in 30 minutes. */
const runDue = async () => {
  await vi.advanceTimersByTimeAsync(1);
  await t.finishInProgressScheduledFunctions();
};

beforeEach(async () => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.useFakeTimers({ now: NOW });
  fetchMock.mockReset().mockImplementation(async () => new Response("ok"));
  vi.stubGlobal("fetch", fetchMock);
  t = setup();
  projectId = await newProject(ALICE);
  bobsProjectId = await newProject(BOB);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("connecting", () => {
  test("a code connects the Slack account once", async () => {
    await saveCode(ALICE, "code");
    expect(await as(ALICE).query(api.chatApps.get, {})).toBeNull();
    expect(await connect("wrong")).toBe(false);
    expect(await connect("code")).toBe(true);
    expect(await as(ALICE).query(api.chatApps.get, {})).toEqual({ ...NAMES, projectId: null, dailyLimit: 5 });
    expect(await connect("code", { teamId: "T1", slackUserId: "U2" })).toBe(false);
  });

  test("a code stops working after 10 minutes, and when a newer one is made", async () => {
    await saveCode(ALICE, "old");
    await saveCode(ALICE, "new");
    expect(await connect("old")).toBe(false);
    vi.setSystemTime(NOW + CODE_TTL_MS);
    expect(await connect("new")).toBe(false);
  });

  test("a deleted account gets no code", async () => {
    await t.run((ctx) => ctx.db.insert("users", { clerkUserId: ALICE, name: "", updatedAt: 0, deletedAt: 1 }));
    await expect(saveCode(ALICE, "code")).rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
    expect(await links()).toEqual([]);
  });

  test("a Slack account belongs to the account it was connected to last", async () => {
    await connected();
    await saveCode(BOB, "bobs");
    expect(await connect("bobs")).toBe(true);
    expect(await as(ALICE).query(api.chatApps.get, {})).toBeNull();
    expect((await links()).map(({ userId }) => userId)).toEqual([BOB]);
  });
});

describe("who may do what", () => {
  test("signed-out callers are refused", async () => {
    await expect(t.query(api.chatApps.get, {})).rejects.toThrow("Unauthorized");
    await expect(t.mutation(api.chatApps.update, { dailyLimit: 1 })).rejects.toThrow("Unauthorized");
    await expect(t.mutation(api.chatApps.disconnect, {})).rejects.toThrow("Unauthorized");
  });

  test("another user sees and changes nothing", async () => {
    await connected();
    await claim("r1");
    const before = [await links(), await requests()];
    expect(await as(BOB).query(api.chatApps.get, {})).toBeNull();
    await expect(as(BOB).mutation(api.chatApps.update, { dailyLimit: 25 })).rejects.toThrow("isn't connected");
    await as(BOB).mutation(api.chatApps.disconnect, {});
    expect([await links(), await requests()]).toEqual(before);
  });

  test("nobody can pick another user's project, or a limit that isn't offered", async () => {
    await connected();
    await expect(as(ALICE).mutation(api.chatApps.update, { projectId: bobsProjectId })).rejects.toThrow("Unauthorized access");
    for (const dailyLimit of [0, 6, 1_000, -1]) {
      await expect(as(ALICE).mutation(api.chatApps.update, { dailyLimit })).rejects.toThrow("Pick one");
    }
    expect(await as(ALICE).query(api.chatApps.get, {})).toMatchObject({ projectId, dailyLimit: 5 });
  });

  test("the server's functions need its key", async () => {
    const conversationId = await t.run((ctx) => ctx.db.insert("conversations", { projectId, title: "c", updatedAt: 1 }));
    const wrong = { internalKey: "guess" };
    await expect(t.mutation(api.chatApps.saveCode, { ...wrong, userId: ALICE, codeHash: "x" })).rejects.toThrow("Invalid internal key");
    await expect(t.mutation(api.chatApps.connect, { ...wrong, codeHash: "x", ...SLACK, ...NAMES })).rejects.toThrow("Invalid internal key");
    await expect(t.mutation(api.chatApps.giveBack, { ...wrong, conversationId })).rejects.toThrow("Invalid internal key");
    await expect(t.mutation(api.chatApps.claim, {
      ...wrong, ...SLACK, requestHash: "x", responseUrl: RESPONSE_URL, appUrl: "https://app.example.com",
    })).rejects.toThrow("Invalid internal key");
  });
});

describe("a request", () => {
  test("opens a chat in the chosen project, on the user's default model", async () => {
    await connected();
    await t.run((ctx) => ctx.db.insert("userAiPreferences", { userId: ALICE, defaultModelId: "m", updatedAt: 1 }));
    const { conversationId, ...rest } = await claimed("r1");
    expect(rest).toEqual({
      state: "claimed", userId: ALICE, projectName: "App", projectUrl: `https://app.example.com/projects/${projectId}`, model: { modelId: "m" },
    });
    expect(await t.run((ctx) => ctx.db.get("conversations", conversationId))).toMatchObject({ projectId, title: "New conversation" });
  });

  test("is refused without a connected account or a project of the user's own", async () => {
    expect(await claim("r1")).toEqual({ state: "unlinked" });
    await saveCode(ALICE, "code");
    await connect("code");
    expect(await claim("r1")).toEqual({ state: "no_project" });
    await as(ALICE).mutation(api.chatApps.update, { projectId });
    expect(await claim("r1", { teamId: "T2", slackUserId: "U1" })).toEqual({ state: "unlinked" });
    for (const change of [{ deletingAt: 1 }, { deletingAt: undefined, archivedAt: 1 }, { archivedAt: undefined, ownerId: BOB }]) {
      await t.run((ctx) => ctx.db.patch("projects", projectId, change));
      expect(await claim("r1")).toEqual({ state: "no_project" });
    }
    expect(await requests()).toEqual([]);
  });

  test("delivered twice is taken once, also at the same time", async () => {
    await connected();
    const states = await Promise.all([claim("r1"), claim("r1")]);
    expect(states.map(({ state }) => state).sort()).toEqual(["claimed", "repeated"]);
    expect(await t.run((ctx) => ctx.db.query("conversations").collect())).toHaveLength(1);
  });

  test("stops at the day's limit, and goes on the next UTC day", async () => {
    await connected();
    await as(ALICE).mutation(api.chatApps.update, { dailyLimit: 1 });
    await claimed("r1");
    expect(await claim("r2")).toEqual({ state: "limit", dailyLimit: 1 });
    vi.setSystemTime(NOW + 12 * 60 * 60_000);
    await claimed("r3");
  });

  test("whose send was refused is given back once, and the next one takes its empty chat", async () => {
    await connected();
    await as(ALICE).mutation(api.chatApps.update, { dailyLimit: 1 });
    const { conversationId } = await claimed("r1");
    expect(await giveBack(conversationId)).toBe(true);
    expect(await giveBack(conversationId)).toBe(false);
    expect(await claim("r1")).toEqual({ state: "repeated" });
    expect((await claimed("r2")).conversationId).toBe(conversationId);
    // The second time it was sent, so it stays counted and its run answers.
    const messageId = await addReply(conversationId);
    expect(await giveBack(conversationId)).toBe(false);
    expect(await claim("r3")).toEqual({ state: "limit", dailyLimit: 1 });
    await end(messageId, "Done it.");
    await runDue();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("never stores an address that isn't Slack's", async () => {
    await connected();
    await expect(t.mutation(api.chatApps.claim, {
      internalKey, ...SLACK, requestHash: "r", responseUrl: "https://evil.com/x", appUrl: "https://app.example.com",
    })).rejects.toThrow("Not a Slack response URL");
  });
});

describe("the answer", () => {
  const posted = () => fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(init.body).text]);

  test("goes to Slack when the run ends, once", async () => {
    await connected();
    const { conversationId } = await claimed("r1");
    await end(await addReply(conversationId), "Made it <sticky>.");
    await runDue();
    expect(posted()).toEqual([[RESPONSE_URL, expect.stringMatching(/^Made it &lt;sticky&gt;\.\n\n<https:\/\/app\.example\.com\/projects\//)]]);
    expect((await requests())[0]).not.toHaveProperty("responseUrl");

    await end(await addReply(conversationId), "A later answer.");
    await runDue();
    expect(posted()).toHaveLength(1);
  });

  test("is the run's, not that of a question asked beside it", async () => {
    await connected();
    const { conversationId } = await claimed("r1");
    const run = await addReply(conversationId);
    await end(await addReply(conversationId, { aside: true, mode: "plan" }), "A side answer.");
    await runDue();
    expect(posted()).toEqual([]);
    await end(run, "Made it.");
    await runDue();
    expect(posted()).toEqual([[RESPONSE_URL, expect.stringContaining("Made it.")]]);
  });

  test("says that a run was stopped", async () => {
    await connected();
    const messageId = await addReply((await claimed("r1")).conversationId);
    await t.mutation(api.system.updateMessageStatus, { internalKey, messageId, status: "cancelled" });
    await runDue();
    expect(posted()).toEqual([[RESPONSE_URL, expect.stringContaining("The run was stopped.")]]);
  });

  test("stays in Codenaya after 30 minutes, and for chats that didn't come from Slack", async () => {
    await connected();
    const { conversationId } = await claimed("r1");
    const messageId = await addReply(conversationId);
    await vi.advanceTimersByTimeAsync(REPLY_WINDOW_MS + 1);
    await t.finishInProgressScheduledFunctions();
    expect(await requests()).toEqual([]);
    await end(messageId, "Late.");
    const other = await t.run((ctx) => ctx.db.insert("conversations", { projectId, title: "c", updatedAt: 1 }));
    await end(await addReply(other), "Not for Slack.");
    await runDue();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("stays in Codenaya once Slack is disconnected", async () => {
    await connected();
    const messageId = await addReply((await claimed("r1")).conversationId);
    await as(ALICE).mutation(api.chatApps.disconnect, {});
    expect([await links(), await requests()]).toEqual([[], []]);
    await end(messageId, "Done.");
    await runDue();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("a Slack that doesn't answer leaves no trace of its address in the log", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockImplementation(async () => new Response("", { status: 404 }));
    await connected();
    await end(await addReply((await claimed("r1")).conversationId), "Done.");
    await runDue();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain("hooks.slack.com");
    warn.mockRestore();
  });
});

test("deleting the project keeps the account connected, without a project", async () => {
  await connected();
  await as(ALICE).mutation(api.projects.remove, { id: projectId });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await t.run((ctx) => ctx.db.get("projects", projectId))).toBeNull();
  expect(await as(ALICE).query(api.chatApps.get, {})).toMatchObject({ projectId: null });
  expect(await claim("r1")).toEqual({ state: "no_project" });
});
