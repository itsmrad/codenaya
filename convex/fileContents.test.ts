// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import type { FunctionReturnType } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { readAllFiles, readFilesAtOneMoment } from "../src/features/projects/utils/read-all-files";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { withContents } from "./fileContents";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const INTERNAL_KEY = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";

function setup() {
  // Real per-transaction limits, so batches that would overflow them fail here.
  const t = convexTest({ schema, modules, transactionLimits: true });
  return {
    t,
    alice: t.withIdentity({ subject: ALICE }),
    bob: t.withIdentity({ subject: BOB }),
  };
}

type T = ReturnType<typeof setup>["t"];

/**
 * Alice's project with `src/legacy.ts`, written before #412 (text on the
 * `files` doc), and `src/moved.ts`, created through the API (text in
 * `fileContents`).
 */
async function seedProject(t: T, alice: ReturnType<typeof setup>["alice"]) {
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 0 });
    const srcId = await ctx.db.insert("files", { projectId, name: "src", type: "folder", updatedAt: 0 });
    const legacyId = await ctx.db.insert("files", {
      projectId,
      parentId: srcId,
      name: "legacy.ts",
      type: "file",
      content: "// legacy",
      updatedAt: 0,
    });
    return { projectId, srcId, legacyId };
  });
  const movedId = await alice.mutation(api.files.createFile, {
    projectId: ids.projectId,
    parentId: ids.srcId,
    name: "moved.ts",
    content: "// moved",
  });
  return { ...ids, movedId };
}

/** Over 17 MiB in big00.txt to big34.txt, in batches that a transaction can write. Returns what follows each file's number. */
async function addLargeText(t: T, projectId: Id<"projects">) {
  const text = "x".repeat(900 * 1024);
  for (let batch = 0; batch < 4; batch++) {
    await t.run(async (ctx) => {
      for (let i = 0; i < 5; i++) {
        const fileId = await ctx.db.insert("files", { projectId, name: `big${batch}${i}.txt`, type: "file", updatedAt: 0 });
        await ctx.db.insert("fileContents", { fileId, projectId, content: `${batch}${i}${text}` });
      }
    });
  }
  return text;
}

const contentRows = (t: T) => t.run((ctx) => ctx.db.query("fileContents").collect());

describe("fileContents (#412)", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test("updateFile writes the content row and leaves the files doc untouched", async () => {
    const { t, alice } = setup();
    const { movedId } = await seedProject(t, alice);
    const before = await t.run((ctx) => ctx.db.get("files", movedId));

    await alice.mutation(api.files.updateFile, { id: movedId, content: "// v2" });

    expect(await t.run((ctx) => ctx.db.get("files", movedId))).toEqual(before);
    expect(before).not.toHaveProperty("content");
    expect(await alice.query(api.files.getFile, { id: movedId })).toMatchObject({ content: "// v2" });
  });

  test("a legacy row reads its text until a write moves it", async () => {
    const { t, alice } = setup();
    const { projectId, legacyId } = await seedProject(t, alice);

    expect(await alice.query(api.files.getFile, { id: legacyId })).toMatchObject({ content: "// legacy" });
    expect(
      await t.query(api.system.getFileById, { internalKey: INTERNAL_KEY, projectId, fileId: legacyId }),
    ).toMatchObject({ content: "// legacy" });
    const withUrls = await alice.query(api.files.getFilesWithUrls, { projectId });
    expect(Object.fromEntries(withUrls.map((file) => [file.name, file.content]))).toEqual({
      src: undefined,
      "legacy.ts": "// legacy",
      "moved.ts": "// moved",
    });

    await t.mutation(api.system.updateFile, {
      internalKey: INTERNAL_KEY,
      projectId,
      fileId: legacyId,
      content: "// v2",
    });
    expect(await t.run((ctx) => ctx.db.get("files", legacyId))).not.toHaveProperty("content");
    expect(await alice.query(api.files.getFile, { id: legacyId })).toMatchObject({ content: "// v2" });
  });

  test("file lists return metadata only, for legacy and moved rows", async () => {
    const { t, alice } = setup();
    const { projectId, srcId } = await seedProject(t, alice);

    const lists = [
      await alice.query(api.files.getFiles, { projectId }),
      await alice.query(api.files.getFolderContents, { projectId, parentId: srcId }),
      await t.query(api.system.getProjectFiles, { internalKey: INTERNAL_KEY, projectId }),
    ];
    for (const files of lists) {
      expect(files.map((file) => file.name)).toEqual(expect.arrayContaining(["legacy.ts", "moved.ts"]));
      for (const file of files) expect(file).not.toHaveProperty("content");
    }
  });

  test("withContents finds the text of files outside a cut-short content range", async () => {
    const { t, alice } = setup();
    const { projectId } = await seedProject(t, alice);
    await alice.mutation(api.files.createFile, { projectId, name: "later.ts", content: "// later" });

    // One file of three text files: the range returns moved.ts's row, not later.ts's.
    const texts = await t.run(async (ctx) => {
      const files = await ctx.db
        .query("files")
        .withIndex("by_project", (q) => q.eq("projectId", projectId))
        .collect();
      const later = files.filter((file) => file.name === "later.ts");
      return (await withContents(ctx, projectId, later)).map((file) => file.content);
    });
    expect(texts).toEqual(["// later"]);
  });

  test("a list of 2,000 moved files reads only their metadata", async () => {
    const { t, alice } = setup();
    const projectId = await t.run((ctx) =>
      ctx.db.insert("projects", { name: "Big", ownerId: ALICE, updatedAt: 0 }),
    );
    await t.run(async (ctx) => {
      for (let i = 0; i < 2000; i++) {
        const fileId = await ctx.db.insert("files", { projectId, name: `f${i}.ts`, type: "file", updatedAt: 0 });
        await ctx.db.insert("fileContents", { fileId, projectId, content: "x".repeat(500) });
      }
    });

    const bytesRead = await alice.run(async (ctx) => {
      await ctx.runQuery(api.files.getFiles, { projectId });
      return (await ctx.meta.getTransactionMetrics()).bytesRead.used;
    });
    expect(bytesRead).toBeLessThan(2000 * 400);
  });

  test("backfill moves every legacy row in byte-capped batches, and a rerun moves none", async () => {
    vi.useFakeTimers();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { t, alice } = setup();
    const { projectId } = await seedProject(t, alice);
    // 20 docs of ~900 KB: one fixed-count batch would read past the 16 MiB cap.
    const big = "x".repeat(900 * 1024);
    for (let i = 0; i < 20; i++) {
      await t.run((ctx) =>
        ctx.db.insert("files", { projectId, name: `big${i}.txt`, type: "file", content: big, updatedAt: 0 }),
      );
    }

    await t.mutation(internal.fileContents.backfill, { cursor: null, moved: 0 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(log).toHaveBeenCalledWith("[fileContents] backfill done, moved 21 files");

    // One file per read: the whole project's text is over a transaction's read cap.
    const files = await t.run((ctx) => ctx.db.query("files").collect());
    for (const file of files) {
      expect(file).not.toHaveProperty("content");
      if (file.type === "folder") continue;
      const stored = await alice.query(api.files.getFile, { id: file._id });
      expect(stored?.content).toBe(
        { "legacy.ts": "// legacy", "moved.ts": "// moved" }[file.name] ?? big,
      );
    }

    await t.mutation(internal.fileContents.backfill, { cursor: null, moved: 0 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(log).toHaveBeenLastCalledWith("[fileContents] backfill done, moved 0 files");
  });

  test("deleting a file, a folder, an import's files or the project leaves no content rows", async () => {
    vi.useFakeTimers();
    const { t, alice } = setup();

    const one = await seedProject(t, alice);
    await alice.mutation(api.files.deleteFile, { id: one.movedId });
    expect((await contentRows(t)).map((row) => row.fileId)).not.toContain(one.movedId);
    await alice.mutation(api.files.deleteFile, { id: one.srcId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await contentRows(t)).toEqual([]);

    // A binary file the agent wrote text into still has its row removed.
    const binary = await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["png"]));
      return ctx.db.insert("files", { projectId: one.projectId, name: "logo.png", type: "file", storageId, updatedAt: 0 });
    });
    await t.mutation(api.system.updateFile, { internalKey: INTERNAL_KEY, projectId: one.projectId, fileId: binary, content: "x" });
    await alice.mutation(api.files.deleteFile, { id: binary });
    expect(await contentRows(t)).toEqual([]);

    const two = await seedProject(t, alice);
    let done = false;
    while (!done) {
      ({ done } = await t.mutation(api.system.cleanup, { internalKey: INTERNAL_KEY, projectId: two.projectId }));
    }
    expect(await contentRows(t)).toEqual([]);

    const three = await seedProject(t, alice);
    await alice.mutation(api.projects.remove, { id: three.projectId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await contentRows(t)).toEqual([]);
  });

  test("duplicate copies the text to the new files, and later edits stay apart", async () => {
    vi.useFakeTimers();
    const { t, alice } = setup();
    const { projectId, legacyId, movedId } = await seedProject(t, alice);

    const copyId = await alice.mutation(api.projects.duplicate, { id: projectId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await alice.mutation(api.files.updateFile, { id: movedId, content: "// edited" });
    await alice.mutation(api.files.updateFile, { id: legacyId, content: "// edited" });

    const copy = await alice.query(api.files.getFilesWithUrls, { projectId: copyId });
    expect(Object.fromEntries(copy.map((file) => [file.name, file.content]))).toEqual({
      src: undefined,
      "legacy.ts": "// legacy",
      "moved.ts": "// moved",
    });
    const copyRows = (await contentRows(t)).filter((row) => row.projectId === copyId);
    expect(copyRows.map((row) => row.fileId).sort()).toEqual(
      copy.filter((file) => file.type === "file").map((file) => file._id).sort(),
    );
  });

  test("another user or project can't read the text", async () => {
    const { t, alice, bob } = setup();
    const { movedId, legacyId, projectId } = await seedProject(t, alice);
    const otherProjectId: Id<"projects"> = await t.run((ctx) =>
      ctx.db.insert("projects", { name: "Other", ownerId: ALICE, updatedAt: 0 }),
    );

    for (const id of [movedId, legacyId]) {
      await expect(bob.query(api.files.getFile, { id })).rejects.toThrow();
      expect(
        await t.query(api.system.getFileById, { internalKey: INTERNAL_KEY, projectId: otherProjectId, fileId: id }),
      ).toBeNull();
    }
    await expect(bob.query(api.files.getFilesWithUrls, { projectId })).rejects.toThrow();
  });

  test("a project with more text than one transaction can read is read in parts, by its owner only", async () => {
    const { t, alice, bob } = setup();
    const { projectId } = await seedProject(t, alice);
    const text = await addLargeText(t, projectId);
    await alice.mutation(api.files.createFile, { projectId, name: ".env", content: "KEY=secret" });
    const key = { internalKey: INTERNAL_KEY, projectId };

    await expect(alice.query(api.files.getFilesWithUrls, { projectId })).rejects.toThrow("LIMIT_EXCEEDED");
    const owner = await readAllFiles(
      () => alice.query(api.files.getFilesWithUrls, { projectId }),
      (cursor) => alice.query(api.files.getFilesPart, { projectId, cursor }),
    );
    const build = await readAllFiles(
      () => t.query(api.files.getBuildFiles, key),
      (cursor) => t.query(api.files.getBuildFilesPart, { ...key, cursor }),
    );
    const scan = await readAllFiles(
      () => t.query(api.system.getProjectFilesWithUrls, key),
      (cursor) => t.query(api.system.getProjectFilesPart, { ...key, cursor }),
    );
    for (const files of [owner, build, scan]) {
      const texts = new Map(files.map((file) => [file.name, file.content]));
      expect(texts.get("legacy.ts")).toBe("// legacy");
      expect(texts.get("moved.ts")).toBe("// moved");
      for (let batch = 0; batch < 4; batch++) {
        for (let i = 0; i < 5; i++) expect(texts.get(`big${batch}${i}.txt`) === `${batch}${i}${text}`).toBe(true);
      }
    }
    // Secrets stay out of a build, in the texts as well as in the list.
    expect(build.some((file) => file.name === ".env")).toBe(false);
    expect(scan.find((file) => file.name === ".env")?.content).toBe("KEY=secret");
    const secretId = scan.find((file) => file.name === ".env")!._id;

    let cursor: string | null = null;
    let parts = 0;
    do {
      await expect(bob.query(api.files.getFilesPart, { projectId, cursor })).rejects.toThrow();
      await expect(t.query(api.files.getFilesPart, { projectId, cursor })).rejects.toThrow();
      await expect(t.query(api.files.getBuildFilesPart, { ...key, internalKey: "wrong", cursor })).rejects.toThrow();
      await expect(t.query(api.system.getProjectFilesPart, { ...key, internalKey: "wrong", cursor })).rejects.toThrow();
      const part: FunctionReturnType<typeof api.files.getBuildFilesPart> = await t.query(api.files.getBuildFilesPart, { ...key, cursor });
      expect(part.texts.some(({ fileId }) => fileId === secretId)).toBe(false);
      cursor = part.next;
      parts++;
    } while (cursor !== null);
    expect(parts).toBeGreaterThan(3);
  }, 30_000);

  describe("a project too large for one query, on its way to GitHub or a host", () => {
    const send = (t: T, projectId: Id<"projects">, afterPart: (read: number) => Promise<unknown> = async () => {}, withFolderRepo?: boolean) => {
      let read = 0;
      const args = { internalKey: INTERNAL_KEY, projectId, withFolderRepo };
      return readFilesAtOneMoment(
        () => t.query(api.files.getTransferFiles, args),
        async (cursor) => {
          const part = await t.query(api.files.getTransferFilesPart, { ...args, cursor });
          await afterPart(++read);
          return part;
        },
      );
    };
    const large = async () => {
      const { t, alice } = setup();
      const ids = await seedProject(t, alice);
      return { t, alice, ...ids, text: await addLargeText(t, ids.projectId) };
    };

    test("is whole, without secrets and the second repository's files", async () => {
      const { t, alice, projectId, srcId, text } = await large();
      const add = (name: string, parentId?: Id<"files">) => alice.mutation(api.files.createFile, { projectId, name, parentId, content: `in ${name}` });
      const secretId = await add(".env");
      const folderId = await t.run((ctx) => ctx.db.insert("files", { projectId, name: "api", type: "folder", updatedAt: 0 }));
      const otherId = await add("server.ts", folderId);
      await t.run((ctx) => ctx.db.patch("projects", projectId, {
        folderRepo: { folderId, path: "api", ready: true, sync: { repo: "octocat/api", branch: "main", lastSyncedSha: "a0", lastSyncedAt: 1 } },
      }));
      await expect(t.query(api.files.getTransferFiles, { internalKey: INTERNAL_KEY, projectId })).rejects.toThrow("LIMIT_EXCEEDED");

      const files = await send(t, projectId);
      const big = files.filter(({ name }) => name.startsWith("big"));
      expect(big).toHaveLength(20);
      expect(big.every(({ name, content }) => content === `${name.slice(3, 5)}${text}`)).toBe(true);
      expect(files.map(({ name }) => name).filter((name) => !name.startsWith("big")).sort()).toEqual(["legacy.ts", "moved.ts", "src"]);
      expect(files.find(({ name }) => name === "moved.ts")).toMatchObject({ parentId: srcId, content: "// moved" });
      const published = (await send(t, projectId, undefined, true)).map(({ name }) => name);
      expect(published).toEqual(expect.arrayContaining(["api", "server.ts"]));
      expect(published).not.toContain(".env");

      let cursor: string | null = null;
      do {
        await expect(t.query(api.files.getTransferFilesPart, { internalKey: "wrong", projectId, cursor })).rejects.toThrow();
        const part: FunctionReturnType<typeof api.files.getTransferFilesPart> =
          await t.query(api.files.getTransferFilesPart, { internalKey: INTERNAL_KEY, projectId, cursor });
        expect(part.texts.filter(({ fileId }) => fileId === secretId || fileId === otherId)).toEqual([]);
        cursor = part.next;
      } while (cursor !== null);
    }, 30_000);

    test("is read again when files change between two parts", async () => {
      const { t, alice, projectId, movedId, legacyId } = await large();
      // After the first part, which already has moved.ts's text.
      const files = await send(t, projectId, async (read) => {
        if (read !== 1) return;
        await alice.mutation(api.files.updateFile, { id: movedId, content: "// v2" });
        await alice.mutation(api.files.deleteFile, { id: legacyId });
        await alice.mutation(api.files.createFile, { projectId, name: "new.ts", content: "// new" });
      });
      const small = files.filter(({ name }) => name.endsWith(".ts")).map(({ name, content }) => [name, content]);
      expect(small.sort()).toEqual([["moved.ts", "// v2"], ["new.ts", "// new"]]);
    }, 30_000);

    test("is refused while files keep changing", async () => {
      const { t, alice, projectId, movedId } = await large();
      await expect(send(t, projectId, (read) => alice.mutation(api.files.updateFile, { id: movedId, content: `// v${read}` })))
        .rejects.toMatchObject({ data: { code: "CONFLICT" } });
    }, 30_000);
  });
});
