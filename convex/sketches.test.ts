/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import schema from "./schema";
import { MAX_SKETCHES_PER_DAY, SKETCH_DEADLINE_MS } from "./sketches";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "ik";
const ALICE = "user_alice";
const CONTENT = {
  name: "Leaf", layout: "list" as const, font: "sans" as const, background: "#ffffff", surface: "#f4f4f4", text: "#111111", accent: "#0a7a4b",
  menu: ["Plants"], headline: "Water on time", intro: "Your plants.", action: "Add plant",
  sections: [{ title: "Today", items: [{ title: "Fern", text: "Water now" }] }],
};
const USAGE = { modelId: "mini", inputTokens: 1_000, outputTokens: 800, costUsd: 0.0005 };

const setup = () => convexTest(schema, modules);
type T = ReturnType<typeof setup>;

/** A new project whose first run is going. */
const newProject = (t: T, project: Partial<Doc<"projects">> = {}, message: Partial<Doc<"messages">> = {}) =>
  t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "app", ownerId: ALICE, updatedAt: 1, firstBuildPending: true, ...project });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "New chat", updatedAt: 1 });
    const messageId = await ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "", status: "processing", ...message });
    return { projectId, messageId };
  });
const reserve = (t: T, ids: { projectId: Id<"projects">; messageId: Id<"messages"> }) => t.mutation(api.sketches.reserve, { internalKey, ...ids });
const finish = (t: T, projectId: Id<"projects">, content?: typeof CONTENT) =>
  t.mutation(api.sketches.finish, { internalKey, projectId, ...USAGE, ...(content && { content }) });
const shown = (t: T, projectId: Id<"projects">, subject = ALICE) => t.withIdentity({ subject }).query(api.sketches.getForProject, { projectId });
const rows = (t: T) => t.run((ctx) => ctx.db.query("sketches").take(50));

beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("reserve", () => {
  test("gives a project one sketch", async () => {
    const t = setup();
    const ids = await newProject(t);
    expect(await reserve(t, ids)).toBe(true);
    expect(await reserve(t, ids)).toBe(false);
    expect(await rows(t)).toHaveLength(1);
  });

  test.each<[string, Partial<Doc<"projects">>, Partial<Doc<"messages">>]>([
    ["whose first build is done", { firstBuildPending: undefined }, {}],
    ["being deleted", { deletingAt: 1 }, {}],
    ["whose run only plans", {}, { mode: "plan" }],
    ["whose run was stopped", {}, { status: "cancelled" }],
  ])("refuses a project %s", async (_, project, message) => {
    const t = setup();
    expect(await reserve(t, await newProject(t, project, message))).toBe(false);
    expect(await rows(t)).toEqual([]);
  });

  test("refuses another project's message", async () => {
    const t = setup();
    const [one, two] = [await newProject(t), await newProject(t)];
    expect(await reserve(t, { projectId: one.projectId, messageId: two.messageId })).toBe(false);
  });

  test("stops at the owner's limit for 24 hours, and not for others", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
    const t = setup();
    for (let i = 0; i < MAX_SKETCHES_PER_DAY; i++) expect(await reserve(t, await newProject(t))).toBe(true);
    expect(await reserve(t, await newProject(t))).toBe(false);
    expect(await reserve(t, await newProject(t, { ownerId: "user_bob" }))).toBe(true);
    vi.setSystemTime(1_800_000_000_000 + 25 * 60 * 60 * 1000);
    expect(await reserve(t, await newProject(t))).toBe(true);
  });

  test("needs the internal key", async () => {
    const t = setup();
    await expect(t.mutation(api.sketches.reserve, { internalKey: "nope", ...(await newProject(t)) })).rejects.toThrow();
  });
});

describe("finish", () => {
  test("shows the sketch to its owner only, and charges no credits", async () => {
    const t = setup();
    const ids = await newProject(t);
    expect(await shown(t, ids.projectId)).toBeNull();
    await reserve(t, ids);
    expect(await shown(t, ids.projectId)).toBeNull();
    await finish(t, ids.projectId, CONTENT);

    expect(await shown(t, ids.projectId)).toEqual(CONTENT);
    await expect(shown(t, ids.projectId, "user_bob")).rejects.toThrow();
    await expect(t.query(api.sketches.getForProject, { projectId: ids.projectId })).rejects.toThrow();
    expect(await rows(t)).toMatchObject([USAGE]);
    expect(await t.run((ctx) => ctx.db.query("creditLedger").take(5))).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("creditAccounts").take(5))).toEqual([]);
  });

  test("keeps the cost but not the sketch when it came late or wasn't one", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
    const t = setup();
    const [late, broken] = [await newProject(t), await newProject(t)];
    await reserve(t, late);
    await reserve(t, broken);
    await finish(t, broken.projectId);
    vi.setSystemTime(1_800_000_000_000 + SKETCH_DEADLINE_MS + 1_000);
    await finish(t, late.projectId, CONTENT);
    expect(await shown(t, late.projectId)).toBeNull();
    expect(await shown(t, broken.projectId)).toBeNull();
    expect(await rows(t)).toMatchObject([USAGE, USAGE]);
  });

  test("adds to the model's spend once, and nothing for a deleted project", async () => {
    const t = setup();
    await t.run((ctx) => ctx.db.insert("platformCatalog", {
      models: [{
        id: "mini", name: "Mini", vendor: "x", provider: "openrouter", providerModelId: "mini", vision: false, tools: "reported",
        pricing: { mode: "split", inputUsdPerMTok: 0.1, outputUsdPerMTok: 0.5 }, access: "everyone", hidden: true,
        spendLimit: { totalUsd: 1, resets: "never" },
      }],
      defaultModelId: "mini", utilityModelId: "mini", updatedAt: 1, updatedBy: "admin",
    }));
    const ids = await newProject(t);
    await finish(t, ids.projectId, CONTENT);
    expect(await rows(t)).toEqual([]);
    await reserve(t, ids);
    await finish(t, ids.projectId, CONTENT);
    await finish(t, ids.projectId, CONTENT);
    const spend = await t.query(api.modelSpend.getForServer, { internalKey, userId: ALICE, modelId: "mini" });
    expect(spend.total?.spentUsd).toBeCloseTo(USAGE.costUsd, 10);
    expect(spend.user?.spentUsd).toBeCloseTo(USAGE.costUsd, 10);
  });
});
