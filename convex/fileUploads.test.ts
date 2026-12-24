// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";

import { MAX_UPLOAD_FILE_BYTES } from "../src/features/projects/upload-limits";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const ALICE = "user_alice";
const BOB = "user_bob";

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "Mine", ownerId: ALICE, updatedAt: 0 });
    const otherProjectId = await ctx.db.insert("projects", { name: "Other", ownerId: BOB, updatedAt: 0 });
    const folderId = await ctx.db.insert("files", { projectId, name: "src", type: "folder", updatedAt: 0 });
    const otherFolderId = await ctx.db.insert("files", {
      projectId: otherProjectId,
      name: "secret",
      type: "folder",
      updatedAt: 0,
    });
    const fileId = await ctx.db.insert("files", {
      projectId,
      name: "logo.png",
      type: "file",
      updatedAt: 0,
    });
    await ctx.db.insert("fileContents", { fileId, projectId, content: "old" });
    return { projectId, otherProjectId, folderId, otherFolderId, fileId };
  });
  const store = (body: BlobPart) => t.run((ctx) => ctx.storage.store(new Blob([body])));
  return {
    t,
    alice: t.withIdentity({ subject: ALICE }),
    bob: t.withIdentity({ subject: BOB }),
    store,
    ...ids,
  };
}

const save = (
  who: Awaited<ReturnType<typeof setup>>["alice"],
  args: {
    projectId: Id<"projects">;
    parentId?: Id<"files">;
    name: string;
    storageId: Id<"_storage">;
    onConflict?: "replace" | "keepBoth";
  },
) => who.action(api.fileUploads.saveUploadedFile, args);

describe("fileUploads.saveUploadedFile", () => {
  test("refuses another user's project", async () => {
    const { bob, projectId, store } = await setup();
    const storageId = await store("hello");
    await expect(save(bob, { projectId, name: "a.txt", storageId })).rejects.toThrow(/Unauthorized/);
  });

  test("refuses a folder from another project and releases nothing it does not own", async () => {
    const { t, alice, projectId, otherFolderId, store } = await setup();
    const storageId = await store("hello");
    const result = await save(alice, { projectId, parentId: otherFolderId, name: "a.txt", storageId });
    expect(result).toMatchObject({ status: "error", message: "Parent folder not found" });
    expect(await t.run((ctx) => ctx.db.system.get("_storage", storageId))).toBeNull();
  });

  test("refuses a blob another file already holds", async () => {
    const { t, alice, projectId, store } = await setup();
    const storageId = await store("png");
    await t.run((ctx) =>
      ctx.db.insert("files", { projectId, name: "held.png", type: "file", storageId, updatedAt: 0 }),
    );
    await expect(save(alice, { projectId, name: "copy.png", storageId })).resolves.toMatchObject({
      status: "error",
      message: "Upload not found",
    });
    expect(await t.run((ctx) => ctx.db.system.get("_storage", storageId))).not.toBeNull();
  });

  test("refuses a file over the server size and deletes the blob", async () => {
    const { t, alice, projectId, store } = await setup();
    const storageId = await store(new Uint8Array(MAX_UPLOAD_FILE_BYTES + 1));
    const result = await save(alice, { projectId, name: "big.bin", storageId });
    expect(result.status).toBe("error");
    expect(await t.run((ctx) => ctx.db.system.get("_storage", storageId))).toBeNull();
  });

  test("refuses a secret name and points to Environment variables", async () => {
    const { t, alice, projectId, store } = await setup();
    const storageId = await store("SECRET=1");
    const result = await save(alice, { projectId, name: ".env", storageId });
    expect(result).toMatchObject({ status: "error" });
    if (result.status === "error") expect(result.message).toMatch(/Environment variables/);
    expect(await t.run((ctx) => ctx.db.system.get("_storage", storageId))).toBeNull();
  });

  test("asks on a name conflict, then replace and keep both", async () => {
    const { t, alice, projectId, fileId, store } = await setup();
    const first = await store("new-bytes");
    expect(await save(alice, { projectId, name: "logo.png", storageId: first })).toEqual({
      status: "conflict",
      name: "logo.png",
    });
    expect(await t.run((ctx) => ctx.db.system.get("_storage", first))).not.toBeNull();

    const replaced = await save(alice, {
      projectId,
      name: "logo.png",
      storageId: first,
      onConflict: "replace",
    });
    expect(replaced).toMatchObject({ status: "saved", fileId, name: "logo.png" });

    const second = await store("kept");
    const kept = await save(alice, {
      projectId,
      name: "logo.png",
      storageId: second,
      onConflict: "keepBoth",
    });
    expect(kept).toMatchObject({ status: "saved", name: "logo (2).png" });
  });

  test("refuses replacing a locked file", async () => {
    const { t, alice, projectId, fileId, store } = await setup();
    await t.run((ctx) => ctx.db.patch("files", fileId, { locked: true }));
    const storageId = await store("nope");
    await expect(
      save(alice, { projectId, name: "logo.png", storageId, onConflict: "replace" }),
    ).rejects.toThrow(/locked/i);
  });

  test("stores editor text as content and a png as binary", async () => {
    const { t, alice, projectId, store } = await setup();
    const textId = await store("export const n = 1;\n");
    const text = await save(alice, { projectId, name: "n.ts", storageId: textId });
    expect(text.status).toBe("saved");
    if (text.status !== "saved") throw new Error("expected saved");
    const textFile = await t.run((ctx) => ctx.db.get("files", text.fileId));
    expect(textFile?.storageId).toBeUndefined();
    expect(await t.run((ctx) => ctx.db.system.get("_storage", textId))).toBeNull();
    expect((await alice.query(api.files.getFile, { id: text.fileId }))?.content).toBe("export const n = 1;\n");

    const pngId = await store(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
    const png = await save(alice, { projectId, name: "pic.png", storageId: pngId });
    expect(png.status).toBe("saved");
    if (png.status !== "saved") throw new Error("expected saved");
    expect(await t.run((ctx) => ctx.db.get("files", png.fileId))).toMatchObject({ storageId: pngId });
  });

  test("refuses a deleted or archived project", async () => {
    const { t, alice, projectId, store } = await setup();
    const storageId = await store("x");
    await t.run((ctx) => ctx.db.patch("projects", projectId, { deletingAt: Date.now() }));
    await expect(save(alice, { projectId, name: "a.txt", storageId })).rejects.toThrow(/not found/i);

    const archived = await setup();
    const blob = await archived.store("x");
    await archived.t.run((ctx) => ctx.db.patch("projects", archived.projectId, { archivedAt: Date.now() }));
    await expect(
      save(archived.alice, { projectId: archived.projectId, name: "a.txt", storageId: blob }),
    ).rejects.toThrow(/archived/i);
  });
});
