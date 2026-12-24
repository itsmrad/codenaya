// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { BOT_NOTES_MAX_LENGTH, CLOSED_SUGGESTIONS_KEPT, MAX_BOTS_PER_PROJECT, SUGGESTION_MAX_LENGTH } from "../src/features/bots/limits";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";

const setup = () => {
  const t = convexTest(schema, modules);
  return { t, alice: t.withIdentity({ subject: ALICE }), bob: t.withIdentity({ subject: BOB }) };
};
type T = ReturnType<typeof setup>["t"];

const code = (expected: string) => ({ data: { code: expected } });

const FIELDS = {
  name: "Tidy",
  instructions: "Tidy up the code",
  model: { modelId: "auto" },
  toolNames: ["readFiles", "editFile"],
  skillKeys: [] as string[],
  connectionIds: [] as Id<"projectConnections">[],
  creditsPerRun: 5,
  creditsPerDay: 1_000,
  enabled: true,
};

const addProject = (t: T, ownerId = ALICE) =>
  t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId, updatedAt: 1 }));

/** A bot in a project of its own. */
const addBot = async (t: T, ownerId = ALICE, fields: Partial<typeof FIELDS> = {}) => {
  const projectId = await addProject(t, ownerId);
  const botId = await t
    .withIdentity({ subject: ownerId })
    .mutation(api.bots.create, { projectId, ...FIELDS, ...fields });
  return { projectId, botId };
};

const getBot = (t: T, botId: Id<"bots">) => t.run((ctx) => ctx.db.get("bots", botId)) as Promise<Doc<"bots">>;

beforeEach(() => void vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY));
afterEach(() => vi.unstubAllEnvs());

describe("bots", () => {
  test("the owner creates, reads, changes and deletes a bot", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t, ALICE, { name: "  Tidy  ", toolNames: ["readFiles", "readFiles"] });
    expect(await alice.query(api.bots.get, { botId })).toMatchObject({
      name: "Tidy", toolNames: ["readFiles"], ownerId: ALICE, projectId, consecutiveFailures: 0,
    });

    await alice.mutation(api.bots.update, { botId, name: "Sweeper", mark: "snail", enabled: false });
    expect(await alice.query(api.bots.list, { projectId })).toMatchObject([
      { _id: botId, name: "Sweeper", mark: "snail", enabled: false, instructions: FIELDS.instructions },
    ]);

    await t.mutation(api.bots.remove, { internalKey: INTERNAL_KEY, ownerId: ALICE, botId });
    expect(await alice.query(api.bots.list, { projectId })).toEqual([]);
    await expect(alice.query(api.bots.get, { botId })).rejects.toMatchObject(code("NOT_FOUND"));
  });

  test("remove keeps its result validator when botRuns.ts, which it imports in a circle, loads first", async () => {
    vi.resetModules();
    await import("./botRuns");
    const { remove } = await import("./bots");
    const returns = (remove as unknown as { exportReturns: () => string }).exportReturns();
    expect(JSON.parse(returns)).toMatchObject({ type: "array", value: { type: "object" } });
  });

  // `remove` is server only; its owner check is tested with the stops in botRuns.test.ts.
  test("another user is refused on every bot function, and so is a signed-out one", async () => {
    const { t, bob } = setup();
    const { projectId, botId } = await addBot(t);
    await t.run((ctx) => ctx.db.patch("bots", botId, { notes: "Seen a.ts" }));

    const calls = (as: Pick<T, "query" | "mutation">) => [
      () => as.query(api.bots.list, { projectId }),
      () => as.query(api.bots.get, { botId }),
      () => as.mutation(api.bots.create, { projectId, ...FIELDS }),
      () => as.mutation(api.bots.update, { botId, name: "Mine" }),
      () => as.mutation(api.bots.clearNotes, { botId }),
    ];
    for (const call of calls(bob)) {
      await expect(call()).rejects.toMatchObject({ data: { code: expect.stringMatching(/^(FORBIDDEN|NOT_FOUND)$/) } });
    }
    for (const call of calls(t)) {
      await expect(call()).rejects.toMatchObject(code("UNAUTHENTICATED"));
    }
    expect(await getBot(t, botId)).toMatchObject({ name: "Tidy", notes: "Seen a.ts" });
  });

  test("create and update refuse invalid fields", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    for (const change of [{ name: "   " }, { toolNames: ["delegateTasks"] }, { creditsPerRun: 0 }, { model: { modelId: "" } }]) {
      await expect(alice.mutation(api.bots.create, { projectId, ...FIELDS, ...change })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
      await expect(alice.mutation(api.bots.update, { botId, ...change })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    }
    // Checked against the stored run cap of 5.
    await expect(alice.mutation(api.bots.update, { botId, creditsPerDay: 4 })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
  });

  test("a bot's key, skills and connections must be the owner's and in that project", async () => {
    const { t, alice } = setup();
    const { projectId, botId } = await addBot(t);
    const otherProject = await addProject(t);
    const seeded = await t.run(async (ctx) => {
      const sealed = {
        kekProvider: "local", kekKeyId: "k", wrappedDek: "d", ciphertext: "c", iv: "i", authTag: "a", maskedPreview: "…",
      };
      const key = (userId: string) => ctx.db.insert("aiProviderKeys", {
        userId, provider: "custom", label: "Key", modelIds: ["my-model"], secretRef: `ref-${userId}`,
        ...sealed, status: "active", createdAt: 1, updatedAt: 1,
      });
      const skill = (ownerId: string, project?: Id<"projects">) => ctx.db.insert("skills", {
        ownerId, projectId: project, name: "s", description: "d", body: "b", source: "user", updatedAt: 1,
      });
      const link = async (project: Id<"projects">) => ctx.db.insert("projectConnections", {
        projectId: project, ownerId: ALICE, enabled: true, readOnly: true, providerScope: {}, writeApproved: false,
        createdAt: 1, updatedAt: 1,
        userConnectionId: await ctx.db.insert("userConnections", {
          userId: ALICE, providerId: "p", label: "L", authMode: "none", serverUrl: "https://example.com", status: "active",
          credentialRef: "r", ...sealed, scopes: [], createdAt: 1, updatedAt: 1,
        }),
      });
      return {
        myKey: await key(ALICE), bobsKey: await key(BOB),
        mySkill: await skill(ALICE, projectId), librarySkill: await skill(ALICE),
        otherSkill: await skill(ALICE, otherProject), bobsSkill: await skill(BOB),
        myLink: await link(projectId), otherLink: await link(otherProject),
      };
    });
    const update = (change: Partial<typeof FIELDS> & { model?: Doc<"bots">["model"] }) =>
      alice.mutation(api.bots.update, { botId, ...change });

    const skillKeys = [`user:${seeded.mySkill}`, `user:${seeded.librarySkill}`];
    await update({ model: { keyId: seeded.myKey, modelId: "my-model" }, skillKeys, connectionIds: [seeded.myLink] });
    expect(await getBot(t, botId)).toMatchObject({ skillKeys, connectionIds: [seeded.myLink] });

    await expect(update({ model: { keyId: seeded.bobsKey, modelId: "my-model" } })).rejects.toMatchObject(code("NOT_FOUND"));
    await expect(update({ model: { keyId: seeded.myKey, modelId: "other-model" } })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    // Never stored, so a start never looks up a malformed key id.
    for (const id of ["nope", projectId]) {
      await expect(update({ model: { keyId: id as Id<"aiProviderKeys">, modelId: "my-model" } })).rejects.toThrow("Validator error");
    }
    for (const id of [seeded.otherSkill, seeded.bobsSkill]) {
      await expect(update({ skillKeys: [`user:${id}`] })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
    }
    await expect(update({ connectionIds: [seeded.otherLink] })).rejects.toMatchObject(code("INVALID_ARGUMENT"));

    // A pick removed since doesn't block other edits.
    await t.run((ctx) => ctx.db.delete("projectConnections", seeded.myLink));
    await update({ name: "Renamed" });
    expect(await getBot(t, botId)).toMatchObject({ name: "Renamed", connectionIds: [seeded.myLink] });
  });

  test("a project holds MAX_BOTS_PER_PROJECT bots", async () => {
    const { t, alice } = setup();
    const { projectId } = await addBot(t);
    for (let i = 1; i < MAX_BOTS_PER_PROJECT; i++) await alice.mutation(api.bots.create, { projectId, ...FIELDS });
    await expect(alice.mutation(api.bots.create, { projectId, ...FIELDS })).rejects.toMatchObject(code("LIMIT_EXCEEDED"));
    expect(await alice.query(api.bots.list, { projectId })).toHaveLength(MAX_BOTS_PER_PROJECT);
  });
});

describe("what a run saves on its bot", () => {
  /** Alice's bot that keeps notes, with a run in progress, and another bot of hers beside it. */
  const running = async () => {
    const { t, alice, bob } = setup();
    const { projectId, botId } = await addBot(t, ALICE, { toolNames: ["readFiles", "saveNotes"] });
    const otherId = await alice.mutation(api.bots.create, { projectId, ...FIELDS, toolNames: ["saveNotes"] });
    const { runId, messageId } = await t.run(async (ctx) => {
      const conversationId = await ctx.db.insert("conversations", { projectId, title: "Tidy", updatedAt: 1, botId });
      const messageId = await ctx.db.insert("messages", {
        conversationId, projectId, role: "assistant", content: "", status: "processing",
      });
      const runId = await ctx.db.insert("botRuns", {
        botId, botName: "Tidy", projectId, ownerId: ALICE, dedupeKey: "k", depth: 0, status: "running",
        reservedCredits: 5, conversationId, messageId,
      });
      return { runId, messageId };
    });
    const save = (notes: string, internalKey = INTERNAL_KEY) =>
      t.mutation(api.bots.saveNotes, { internalKey, messageId, notes });
    const suggest = (suggestions: string[], internalKey = INTERNAL_KEY) =>
      t.mutation(api.bots.saveSuggestions, { internalKey, messageId, suggestions });
    return { t, alice, bob, projectId, botId, otherId, runId, save, suggest };
  };
  /** The same, on a run that only looks around. */
  const looking = async () => {
    const all = await running();
    await all.t.run((ctx) => ctx.db.patch("botRuns", all.runId, { suggests: true }));
    return all;
  };

  test("a look around replaces its bot's open suggestions, and those the owner closed don't come back", async () => {
    const { t, alice, bob, botId, otherId, suggest } = await looking();
    const { updatedAt } = await getBot(t, botId);
    expect(await suggest([" Fix a.ts ", "Fix a.ts", "", "Add a test"])).toBeNull();
    expect(await alice.query(api.bots.get, { botId })).toMatchObject({ suggestions: [{ text: "Fix a.ts" }, { text: "Add a test" }], updatedAt });
    expect(await getBot(t, otherId)).not.toHaveProperty("suggestions");

    await expect(bob.mutation(api.bots.closeSuggestion, { botId, text: "Fix a.ts" })).rejects.toMatchObject(code("NOT_FOUND"));
    await expect(t.mutation(api.bots.closeSuggestion, { botId, text: "Fix a.ts" })).rejects.toMatchObject(code("UNAUTHENTICATED"));
    await alice.mutation(api.bots.closeSuggestion, { botId, text: "Fix a.ts" });
    await alice.mutation(api.bots.closeSuggestion, { botId, text: "Never suggested" });
    expect((await getBot(t, botId)).suggestions).toEqual([{ text: "Add a test" }, { text: "Fix a.ts", closed: true }]);

    expect(await suggest(["Fix a.ts", "Rename b.ts"])).toBeNull();
    expect((await getBot(t, botId)).suggestions).toEqual([{ text: "Rename b.ts" }, { text: "Fix a.ts", closed: true }]);
    expect(await suggest([])).toBeNull();
    expect((await getBot(t, botId)).suggestions).toEqual([{ text: "Fix a.ts", closed: true }]);
  });

  test("only the newest closed suggestions are kept", async () => {
    const { t, alice, botId, suggest } = await looking();
    for (let i = 0; i <= CLOSED_SUGGESTIONS_KEPT; i++) {
      await suggest([`Job ${i}`]);
      await alice.mutation(api.bots.closeSuggestion, { botId, text: `Job ${i}` });
    }
    const { suggestions } = await getBot(t, botId);
    expect(suggestions).toHaveLength(CLOSED_SUGGESTIONS_KEPT);
    expect(suggestions?.[0].text).toBe(`Job ${CLOSED_SUGGESTIONS_KEPT}`);
  });

  test("no suggestion is saved without the key, from another run, too many or too long", async () => {
    const { t, botId, runId, suggest } = await running();
    await expect(suggest(["x"], "wrong")).rejects.toMatchObject(code("UNAUTHENTICATED"));
    expect(await suggest(["x"])).toMatch(/can't suggest work/);
    await t.run((ctx) => ctx.db.patch("botRuns", runId, { suggests: true }));
    expect(await suggest(["a", "b", "c", "d"])).toMatch(/At most 3/);
    expect(await suggest(["x".repeat(SUGGESTION_MAX_LENGTH + 1)])).toMatch(/at most 400/);
    await t.run((ctx) => ctx.db.patch("botRuns", runId, { status: "completed" }));
    expect(await suggest(["x"])).toMatch(/was stopped/);
    expect(await getBot(t, botId)).not.toHaveProperty("suggestions");
  });

  test("a run replaces its own bot's only, and the owner reads and clears them", async () => {
    const { t, alice, botId, otherId, save } = await running();
    const { updatedAt } = await getBot(t, botId);
    expect(await save("  Seen a.ts ")).toBeNull();
    expect(await save("Seen a.ts and b.ts")).toBeNull();
    expect(await alice.query(api.bots.get, { botId })).toMatchObject({ notes: "Seen a.ts and b.ts", updatedAt });
    expect(await getBot(t, otherId)).not.toHaveProperty("notes");
    await alice.mutation(api.bots.update, { botId, name: "Renamed" });
    expect(await getBot(t, botId)).toMatchObject({ notes: "Seen a.ts and b.ts" });
    await alice.mutation(api.bots.clearNotes, { botId });
    expect(await getBot(t, botId)).not.toHaveProperty("notes");
  });

  test("a run from before the notes were cleared can't bring them back, and the next one can save", async () => {
    const { t, alice, botId, save } = await running();
    expect(await save("Seen a.ts")).toBeNull();
    // Within one millisecond the run can count as newer than the clearing.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await alice.mutation(api.bots.clearNotes, { botId });
    expect(await save("Seen a.ts")).toMatch(/owner cleared the notes/);
    expect(await getBot(t, botId)).not.toHaveProperty("notes");

    // The same run, now from after the clearing.
    await t.run((ctx) => ctx.db.patch("bots", botId, { notesClearedAt: 1 }));
    expect(await save("Seen b.ts")).toBeNull();
    expect(await getBot(t, botId)).toMatchObject({ notes: "Seen b.ts" });
  });

  test("a save that is too long keeps what was there, and an empty one deletes it", async () => {
    const { t, botId, save } = await running();
    const full = "x".repeat(BOT_NOTES_MAX_LENGTH);
    expect(await save(full)).toBeNull();
    expect(await save(`${full}x`)).toMatch(/at most 2000/);
    expect(await getBot(t, botId)).toMatchObject({ notes: full });
    expect(await save(" ")).toBeNull();
    expect(await getBot(t, botId)).not.toHaveProperty("notes");
  });

  test("nothing is saved without the key, the permission, a running run or the bot", async () => {
    const { t, alice, botId, runId, save } = await running();
    await expect(save("x", "wrong")).rejects.toMatchObject(code("UNAUTHENTICATED"));
    await alice.mutation(api.bots.update, { botId, toolNames: [] });
    expect(await save("x")).toMatch(/no longer keep notes/);
    await alice.mutation(api.bots.update, { botId, toolNames: ["saveNotes"] });
    await t.run((ctx) => ctx.db.patch("botRuns", runId, { status: "completed" }));
    expect(await save("x")).toMatch(/was stopped/);
    expect(await getBot(t, botId)).not.toHaveProperty("notes");
    await t.run((ctx) => ctx.db.patch("botRuns", runId, { status: "running" }));
    await t.run((ctx) => ctx.db.delete("bots", botId));
    expect(await save("x")).toMatch(/was stopped/);
  });
});
