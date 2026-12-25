// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { NEXT_APP_STARTER } from "../src/features/conversations/inngest/next-starter";
import { TANSTACK_START_STARTER } from "../src/features/conversations/inngest/tanstack-start-starter";
import { VITE_REACT_STARTER } from "../src/features/conversations/inngest/vite-starter";
import { getTemplateSeedFiles } from "../src/features/templates/seed-files";
import { readTemplateSource } from "../src/features/templates/server/template-source";
import { STARTER_TEMPLATES } from "../src/features/templates/templates";
import { recordRunStarted } from "./activationEvents";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { buildPathIndex } from "../src/features/conversations/agent-steps";
import schema from "./schema";

vi.mock("./activationEvents", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./activationEvents")>();
  return { ...actual, recordRunStarted: vi.fn(actual.recordRunStarted) };
});

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";

beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY));
afterEach(() => vi.unstubAllEnvs());

// Real per-transaction limits, so a seed set too big for one mutation fails here.
const setup = () => convexTest({ schema, modules, transactionLimits: true });
type T = ReturnType<typeof setup>;

const create = (
  t: T,
  files: readonly { path: string; content: string }[],
  { prompt, internalKey = INTERNAL_KEY, designKit, styleWorld, images }: { prompt?: string; internalKey?: string; designKit?: string; styleWorld?: { name: string; seed: string }; images?: Id<"_storage">[] } = {},
) =>
  t.mutation(api.projectCreate.createSeededProject, {
    internalKey,
    projectName: "app",
    conversationTitle: "New conversation",
    ownerId: ALICE,
    source: prompt ? "dashboard" : "template",
    ...(prompt
      ? { nameSource: "generated" as const, message: { content: prompt, mode: "plan" as const, ...(images ? { images } : {}) } }
      : {}),
    ...(designKit ? { designKit } : {}),
    ...(styleWorld ? { styleWorld } : {}),
    files: [...files],
  });

/** The project's files as path → content, with folders as null. */
const readTree = (t: T, projectId: Id<"projects">) =>
  t.run(async (ctx) => {
    const files = await ctx.db.query("files").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect();
    const contents = await ctx.db.query("fileContents").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect();
    const pathOf = buildPathIndex(files);
    const byFile = new Map(contents.map((row) => [row.fileId, row.content]));
    return Object.fromEntries(files.map((file) => [pathOf(file._id), byFile.get(file._id) ?? null]));
  });

const readAll = (t: T) =>
  t.run(async (ctx) => ({
    projects: await ctx.db.query("projects").collect(),
    conversations: await ctx.db.query("conversations").collect(),
    messages: await ctx.db.query("messages").collect(),
    files: await ctx.db.query("files").collect(),
    fileContents: await ctx.db.query("fileContents").collect(),
    activationEvents: await ctx.db.query("activationEvents").collect(),
    counters: await ctx.db.query("counters").collect(),
  }));

const expectTree = (tree: Record<string, string | null>, files: readonly { path: string; content: string }[]) => {
  const written = Object.fromEntries(Object.entries(tree).filter(([, content]) => content !== null));
  expect(written).toEqual(Object.fromEntries(files.map(({ path, content }) => [path, content])));
  for (const { path } of files) {
    const parts = path.split("/").slice(0, -1);
    parts.forEach((_, i) => expect(tree).toHaveProperty([parts.slice(0, i + 1).join("/")], null));
  }
};

describe("createSeededProject", () => {
  test.each([
    ["Vite", VITE_REACT_STARTER],
    ["Next.js", NEXT_APP_STARTER],
    ["TanStack Start", TANSTACK_START_STARTER],
  ])("creates the %s tree, both messages and each side effect once", async (_name, starter) => {
    const t = setup();
    const { projectId, conversationId, assistantMessageId } = await create(t, starter, { prompt: "Build it" });

    expectTree(await readTree(t, projectId), starter);

    const all = await readAll(t);
    expect(all.projects).toEqual([
      expect.objectContaining({ _id: projectId, name: "app", ownerId: ALICE, firstBuildPending: true, nameSource: "generated" }),
    ]);
    expect(all.conversations).toEqual([
      expect.objectContaining({ _id: conversationId, projectId, title: "New conversation" }),
    ]);
    expect(all.messages).toEqual([
      expect.objectContaining({ conversationId, projectId, role: "user", content: "Build it" }),
      expect.objectContaining({ _id: assistantMessageId, role: "assistant", content: "", status: "processing", mode: "plan" }),
    ]);
    expect(all.counters.reduce((sum, row) => sum + row.value, 0)).toBe(1);
    expect(all.activationEvents.map((event) => [event.name, event.userId, event.projectId])).toEqual(
      ["project_created", "package_json_ready", "run_started", "first_build_started"].map((name) => [name, ALICE, projectId]),
    );
  });

  test.each(STARTER_TEMPLATES)("opens the $id template with its whole source and no run (#362)", async (template) => {
    const t = setup();
    const files = getTemplateSeedFiles(template, await readTemplateSource(template.id));
    const { projectId, assistantMessageId } = await create(t, files);

    expect(assistantMessageId).toBeNull();
    expectTree(await readTree(t, projectId), files);
    const all = await readAll(t);
    expect(all.messages).toEqual([]);
    expect(all.projects[0]).not.toHaveProperty("firstBuildPending");
    expect(all.activationEvents.map((event) => event.name)).toEqual(["project_created", "package_json_ready"]);
  });

  test("keeps the picked design kit on the project, and no field without one", async () => {
    const t = setup();
    await create(t, VITE_REACT_STARTER, { prompt: "Build it", designKit: "arcade" });
    await create(t, VITE_REACT_STARTER, { prompt: "Build it" });
    const { projects } = await readAll(t);
    expect(projects[0].designKit).toBe("arcade");
    expect(projects[1]).not.toHaveProperty("designKit");
  });

  test("keeps the picked style world on the project, and no field without one", async () => {
    const t = setup();
    await create(t, VITE_REACT_STARTER, { prompt: "Build it", styleWorld: { name: "Old cookbook", seed: "k3" } });
    await create(t, VITE_REACT_STARTER, { prompt: "Build it" });
    const { projects } = await readAll(t);
    expect(projects[0].styleWorld).toEqual({ name: "Old cookbook", seed: "k3" });
    expect(projects[1]).not.toHaveProperty("styleWorld");
  });

  // convex-test leaves contentType unset; the real upload sets it.
  const upload = (t: T, contentType: string) =>
    t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob([new Uint8Array(16)]));
      await ctx.db.patch(storageId as unknown as Id<"chatImages">, { contentType } as never);
      return storageId;
    });

  test("puts the uploaded pictures on the first message, as the owner's", async () => {
    const t = setup();
    const images = [await upload(t, "image/png"), await upload(t, "image/jpeg")];
    const { projectId } = await create(t, VITE_REACT_STARTER, { prompt: "Build this", images });
    const { messages } = await readAll(t);
    expect(messages.map((message) => message.images)).toEqual([images, undefined]);
    expect(await t.run((ctx) => ctx.db.query("chatImages").collect())).toEqual(
      images.map((storageId) => expect.objectContaining({ storageId, projectId, ownerId: ALICE })),
    );
  });

  test("refuses a picture another project holds, and a file that is no picture, creating nothing", async () => {
    const t = setup();
    const taken = await upload(t, "image/png");
    await t.run(async (ctx) => {
      const projectId = await ctx.db.insert("projects", { name: "Bob's", ownerId: "user_bob", updatedAt: 1 });
      await ctx.db.insert("chatImages", { storageId: taken, projectId, ownerId: "user_bob" });
    });
    await expect(create(t, VITE_REACT_STARTER, { prompt: "Build this", images: [taken] })).rejects.toThrow("Upload not found");
    await expect(create(t, VITE_REACT_STARTER, { prompt: "Build this", images: [await upload(t, "text/html")] })).rejects.toThrow("Images must be");
    expect((await readAll(t)).projects).toHaveLength(1);
  });

  test("gives an upload address to signed-in users only", async () => {
    const t = setup();
    await expect(t.mutation(api.chatImages.generateStartUploadUrl, {})).rejects.toThrow();
    expect(await t.withIdentity({ subject: ALICE }).mutation(api.chatImages.generateStartUploadUrl, {})).toMatch(/^http/);
  });

  test("leaves nothing behind when the last write fails", async () => {
    const t = setup();
    vi.mocked(recordRunStarted).mockRejectedValueOnce(new Error("midway"));

    await expect(create(t, VITE_REACT_STARTER, { prompt: "Build it" })).rejects.toThrow("midway");

    expect(Object.values(await readAll(t)).flat()).toEqual([]);
  });

  test("refuses a wrong internal key", async () => {
    const t = setup();
    await expect(create(t, VITE_REACT_STARTER, { internalKey: "nope" })).rejects.toThrow("Invalid internal key");
    expect(Object.values(await readAll(t)).flat()).toEqual([]);
  });
});
