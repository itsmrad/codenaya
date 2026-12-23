// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { IMPORT_DISPATCH_FAILED } from "../src/features/projects/constants";

const modules = import.meta.glob("./**/*.ts");
const INTERNAL_KEY = "import-dispatch-key";

beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", INTERNAL_KEY));
afterEach(() => vi.unstubAllEnvs());

async function setup(importStatus: "importing" | "completed" | "failed" = "importing") {
  const t = convexTest(schema, modules);
  const projectId = await t.run((ctx) =>
    ctx.db.insert("projects", {
      name: "Imported",
      ownerId: "alice",
      updatedAt: 0,
      importStatus,
    }),
  );
  return { t, projectId };
}

it("leaves a completed import unchanged and reports that the job started", async () => {
  const { t, projectId } = await setup("completed");

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: INTERNAL_KEY,
      projectId,
    }),
  ).resolves.toEqual({ started: true });

  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importStatus).toBe("completed");
  expect(project?.importError).toBeUndefined();
});

it("keeps the job's own failure reason", async () => {
  const { t, projectId } = await setup("failed");
  await t.run((ctx) => ctx.db.patch("projects", projectId, { importError: "Couldn't find it." }));

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: INTERNAL_KEY,
      projectId,
    }),
  ).resolves.toEqual({ started: true });

  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importError).toBe("Couldn't find it.");
});

it("leaves an importing project that already has a file unchanged", async () => {
  const { t, projectId } = await setup("importing");
  await t.run((ctx) =>
    ctx.db.insert("files", {
      projectId,
      name: "README.md",
      type: "file",
      updatedAt: 0,
    }),
  );

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: INTERNAL_KEY,
      projectId,
    }),
  ).resolves.toEqual({ started: true });

  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importStatus).toBe("importing");
  expect(project?.importError).toBeUndefined();
});

it("marks an importing project with no files as a dispatch failure", async () => {
  const { t, projectId } = await setup("importing");

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: INTERNAL_KEY,
      projectId,
    }),
  ).resolves.toEqual({ started: false });

  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importStatus).toBe("failed");
  expect(project?.importError).toBe(IMPORT_DISPATCH_FAILED);
});

it("rejects a wrong internal key", async () => {
  const { t, projectId } = await setup("importing");

  await expect(
    t.mutation(api.projects.settleImportDispatch, {
      internalKey: "wrong",
      projectId,
    }),
  ).rejects.toThrow();

  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importStatus).toBe(
    "importing",
  );
});
