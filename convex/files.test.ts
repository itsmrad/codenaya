// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const ALICE = "user_alice";

/** Two of Alice's projects, one with a folder holding a file. */
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "Mine", ownerId: ALICE, updatedAt: 0 });
    const otherProjectId = await ctx.db.insert("projects", {
      name: "Other",
      ownerId: "user_bob",
      updatedAt: 0,
    });
    const otherFolderId = await ctx.db.insert("files", {
      projectId: otherProjectId,
      name: "secret",
      type: "folder",
      updatedAt: 0,
    });
    const folderId = await ctx.db.insert("files", { projectId, name: "src", type: "folder", updatedAt: 0 });
    const fileId = await ctx.db.insert("files", {
      projectId,
      parentId: folderId,
      name: "app.ts",
      type: "file",
      content: "",
      updatedAt: 0,
    });
    return { projectId, otherFolderId, folderId, fileId };
  });
  return { t, alice: t.withIdentity({ subject: ALICE }), ...ids };
}

describe("files.createFile / createFolder", () => {
  test("reject a parent from another project or a parent that is a file (#239)", async () => {
    const { alice, projectId, otherFolderId, fileId } = await setup();

    for (const parentId of [otherFolderId, fileId]) {
      await expect(
        alice.mutation(api.files.createFile, { projectId, parentId, name: "x.ts", content: "" })
      ).rejects.toThrow("Parent folder not found");
      await expect(
        alice.mutation(api.files.createFolder, { projectId, parentId, name: "x" })
      ).rejects.toThrow("Parent folder not found");
    }
  });

  test("accept a folder of the same project", async () => {
    const { t, alice, projectId, folderId } = await setup();

    await alice.mutation(api.files.createFile, { projectId, parentId: folderId, name: "b.ts", content: "" });
    await alice.mutation(api.files.createFolder, { projectId, parentId: folderId, name: "lib" });

    const children = await t.run((ctx) =>
      ctx.db
        .query("files")
        .withIndex("by_project_and_parent_and_name", (q) => q.eq("projectId", projectId).eq("parentId", folderId))
        .collect()
    );
    expect(children.map((f) => f.name).sort()).toEqual(["app.ts", "b.ts", "lib"]);
  });
});

describe("files.getFilePath", () => {
  test("stops at the project boundary (#239)", async () => {
    const { t, alice, folderId, otherFolderId, fileId } = await setup();
    // A parent link planted before createFile checked parents.
    await t.run((ctx) => ctx.db.patch(folderId, { parentId: otherFolderId }));

    const path = await alice.query(api.files.getFilePath, { id: fileId });
    expect(path.map((p) => p.name)).toEqual(["src", "app.ts"]);
  });
});

const conflict = (message: string) =>
  expect.objectContaining({ data: { code: "CONFLICT", message } });

test("duplicate names throw a typed CONFLICT the explorer can show (#267)", async () => {
  const t = convexTest(schema, modules);
  const alice = t.withIdentity({ subject: "user_alice" });
  const projectId = await t.run((ctx) =>
    ctx.db.insert("projects", { name: "p", ownerId: "user_alice", updatedAt: 0 })
  );
  const file = { projectId, name: "a.ts", content: "" };
  await alice.mutation(api.files.createFile, file);
  await alice.mutation(api.files.createFile, { ...file, name: "b.ts" });
  await alice.mutation(api.files.createFolder, { projectId, name: "src" });

  const duplicate = alice.mutation(api.files.createFile, file);
  await expect(duplicate).rejects.toBeInstanceOf(ConvexError);
  await expect(duplicate).rejects.toEqual(conflict("File already exists"));
  await expect(alice.mutation(api.files.createFolder, { projectId, name: "src" })).rejects.toEqual(
    conflict("Folder already exists")
  );

  const files = await alice.query(api.files.getFolderContents, { projectId });
  const b = files.find((f) => f.name === "b.ts")!;
  await expect(alice.mutation(api.files.renameFile, { id: b._id, newName: "a.ts" })).rejects.toEqual(
    conflict("A file with this name already exists in this location")
  );
});

describe("files.deleteFile", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // Descendants go in scheduled batches, so no transaction holds them all (#212).
  test("deletes a folder with more than 1,000 descendants", async () => {
    vi.useFakeTimers();
    const { t, alice, projectId, folderId } = await setup();
    await t.run(async (ctx) => {
      const lib = await ctx.db.insert("files", { projectId, parentId: folderId, name: "lib", type: "folder", updatedAt: 0 });
      for (let i = 0; i < 1000; i++) {
        const parentId = i % 2 ? lib : folderId;
        await ctx.db.insert("files", { projectId, parentId, name: `f${i}.ts`, type: "file", content: "", updatedAt: 0 });
      }
    });

    await alice.mutation(api.files.deleteFile, { id: folderId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const left = await t.run((ctx) =>
      ctx.db.query("files").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect()
    );
    expect(left).toEqual([]);
  });
});

test("reading a deleted file returns nothing, a foreign file still throws", async () => {
  const { alice, fileId, otherFolderId } = await setup();
  await alice.mutation(api.files.deleteFile, { id: fileId });
  const forbidden = expect.objectContaining({ data: expect.objectContaining({ code: "FORBIDDEN" }) });

  await expect(alice.query(api.files.getFile, { id: fileId })).resolves.toBeNull();
  await expect(alice.query(api.files.getFilePath, { id: fileId })).resolves.toEqual([]);
  await expect(alice.query(api.files.getFile, { id: otherFolderId })).rejects.toEqual(forbidden);
  await expect(alice.query(api.files.getFilePath, { id: otherFolderId })).rejects.toEqual(forbidden);
});

// getOwnedProject treats a project being deleted as gone (#212).
test("file reads and writes on a project being deleted throw NOT_FOUND", async () => {
  const { t, alice, projectId, fileId } = await setup();
  await t.run((ctx) => ctx.db.patch("projects", projectId, { deletingAt: 1 }));
  const notFound = expect.objectContaining({ data: expect.objectContaining({ code: "NOT_FOUND" }) });

  await expect(alice.query(api.files.getFiles, { projectId })).rejects.toEqual(notFound);
  await expect(alice.query(api.files.getFile, { id: fileId })).rejects.toEqual(notFound);
  await expect(alice.mutation(api.files.updateFile, { id: fileId, content: "x" })).rejects.toEqual(notFound);
  await expect(
    alice.mutation(api.files.createFile, { projectId, name: "n.ts", content: "" })
  ).rejects.toEqual(notFound);
});

describe("files.updateFile stale editor protection (#581)", () => {
  test("rejects a stale buffer and preserves the newer persisted agent content", async () => {
    const { alice, fileId } = await setup();
    await alice.mutation(api.files.updateFile, { id: fileId, content: "new agent heading" });

    await expect(alice.mutation(api.files.updateFile, {
      id: fileId, content: "old heading plus manual edit", expectedContent: "",
    })).rejects.toMatchObject({ data: { code: "CONFLICT" } });
    expect((await alice.query(api.files.getFile, { id: fileId }))?.content).toBe("new agent heading");
  });
});

test("matching editor bases save both legacy and migrated content; omitted bases stay compatible (#581)", async () => {
  const { alice, projectId, fileId } = await setup();
  await alice.mutation(api.files.updateFile, { id: fileId, content: "first", expectedContent: "" });
  await alice.mutation(api.files.updateFile, { id: fileId, content: "second", expectedContent: "first" });
  expect((await alice.query(api.files.getFile, { id: fileId }))?.content).toBe("second");
  const newId = await alice.mutation(api.files.createFile, { projectId, name: "new.ts", content: "agent" });
  await alice.mutation(api.files.updateFile, { id: newId, content: "manual", expectedContent: "agent" });
  await expect(alice.mutation(api.files.updateFile, { id: newId, content: "stale", expectedContent: "agent" }))
    .rejects.toMatchObject({ data: { code: "CONFLICT" } });
  expect((await alice.query(api.files.getFile, { id: newId }))?.content).toBe("manual");
  await alice.mutation(api.files.updateFile, { id: newId, content: "legacy caller" });
  expect((await alice.query(api.files.getFile, { id: newId }))?.content).toBe("legacy caller");
});

test("guarded saves validate ownership before comparing content (#581)", async () => {
  const { t, alice, fileId } = await setup();
  const bob = t.withIdentity({ subject: "user_bob" });
  for (const expectedContent of ["", "wrong"]) {
    await expect(bob.mutation(api.files.updateFile, { id: fileId, content: "stolen", expectedContent }))
      .rejects.toMatchObject({ data: { code: "FORBIDDEN" } });
  }
  await expect(t.mutation(api.files.updateFile, { id: fileId, content: "anonymous", expectedContent: "" }))
    .rejects.toThrow();
  expect((await alice.query(api.files.getFile, { id: fileId }))?.content).toBe("");
});

test("a guarded empty-text autosave cannot write into a file restored as binary (#581)", async () => {
  const { t, alice, fileId } = await setup();
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["binary"])));
  await t.run((ctx) => ctx.db.patch("files", fileId, { content: undefined, storageId }));
  await expect(alice.mutation(api.files.updateFile, { id: fileId, content: "stale text", expectedContent: "" }))
    .rejects.toMatchObject({ data: { code: "CONFLICT" } });
  expect((await alice.query(api.files.getFile, { id: fileId }))?.content).toBeUndefined();
});

describe("project.updatedAt throttle", () => {
  afterEach(() => vi.restoreAllMocks());

  // Every project query reads the project row, so a patch per autosave re-runs all of them.
  test("saves within a minute keep the content but not a new project time", async () => {
    const { t, alice, projectId, fileId } = await setup();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const updatedAt = () => t.run(async (ctx) => (await ctx.db.get("projects", projectId))!.updatedAt);
    await alice.mutation(api.files.updateFile, { id: fileId, content: "one" });
    expect(await updatedAt()).toBe(1_000_000);

    now.mockReturnValue(1_059_999);
    await alice.mutation(api.files.updateFile, { id: fileId, content: "two" });
    expect(await updatedAt()).toBe(1_000_000);
    expect((await alice.query(api.files.getFile, { id: fileId }))?.content).toBe("two");

    now.mockReturnValue(1_060_000);
    await alice.mutation(api.files.updateFile, { id: fileId, content: "three" });
    expect(await updatedAt()).toBe(1_060_000);
  });
});

test("files.getFileStorageUrl returns one owner URL and nothing to another user", async () => {
  const { t, alice, projectId, fileId } = await setup();
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["png"])));
  const imageId = await t.run((ctx) =>
    ctx.db.insert("files", { projectId, name: "logo.png", type: "file", storageId, updatedAt: 0 }),
  );
  const forbidden = expect.objectContaining({ data: expect.objectContaining({ code: "FORBIDDEN" }) });

  await expect(alice.query(api.files.getFileStorageUrl, { id: imageId })).resolves.toEqual(expect.any(String));
  await expect(alice.query(api.files.getFileStorageUrl, { id: fileId })).resolves.toBeNull();
  await expect(
    t.withIdentity({ subject: "user_bob" }).query(api.files.getFileStorageUrl, { id: imageId }),
  ).rejects.toEqual(forbidden);
});
