// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { inspectImportedProject } from "../src/features/projects/utils/inspect-imported-project";
import { MAX_ENV_KEY_LENGTH, MAX_ENV_VARS } from "../src/features/integrations/env-keys";
import { MAX_IMPORT_ERROR_LENGTH, MAX_SKIPPED_FILE_PATH_LENGTH } from "../src/features/projects/constants";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "import-test-key"));
afterEach(() => vi.unstubAllEnvs());

async function setup(instructions?: string) {
  const t = convexTest(schema, modules);
  const projectId = await t.run((ctx) => ctx.db.insert("projects", {
    name: "Imported", ownerId: "alice", updatedAt: 0, instructions,
  }));
  const args = {
    internalKey: "import-test-key", projectId, status: "completed" as const,
    importInfo: { source: "other-builder" as const, envVarNames: ["API_KEY", "VITE_SUPABASE_URL"] },
  };
  return { t, projectId, args };
}

it("stores names-only metadata, seeds neutral instructions and preserves it on status updates", async () => {
  const { t, projectId, args } = await setup();
  await t.mutation(api.system.updateImportStatus, args);
  await t.mutation(api.system.updateImportStatus, { internalKey: args.internalKey, projectId, status: "failed" });
  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importInfo).toEqual(args.importInfo);
  expect(project?.instructions).toContain("Keep the existing hosted backend");
  expect(await t.run((ctx) => ctx.db.query("projectEnvVars").withIndex("by_project", (q) => q.eq("projectId", projectId)).take(1))).toEqual([]);
});

it("preserves user instructions and rejects a wrong internal key", async () => {
  const { t, projectId, args } = await setup("Keep my instructions");
  await expect(t.mutation(api.system.updateImportStatus, { ...args, internalKey: "wrong" })).rejects.toThrow();
  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importInfo).toBeUndefined();
  await t.mutation(api.system.updateImportStatus, args);
  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.instructions).toBe("Keep my instructions");
  await expect(t.withIdentity({ subject: "bob" }).query(api.projects.getById, { id: projectId })).rejects.toThrow();
});

it("rejects values masquerading as names", async () => {
  const { t, args } = await setup();
  await expect(t.mutation(api.system.updateImportStatus, {
    ...args, importInfo: { envVarNames: ["API_KEY=fake-value"] },
  })).rejects.toThrow();
});

it("accepts capped inspection output while rejecting oversized direct input", async () => {
  const { t, projectId, args } = await setup();
  const names = Array.from({ length: MAX_ENV_VARS + 1 }, (_, i) => `KEY_${String(i).padStart(3, "0")}`);
  const importInfo = inspectImportedProject([{
    path: "src/main.ts",
    content: [...names, "A".repeat(MAX_ENV_KEY_LENGTH + 1)].map((name) => `process.env.${name}`).join(";"),
  }]);
  await t.mutation(api.system.updateImportStatus, { ...args, importInfo });
  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importStatus).toBe("completed");
  expect(project?.importInfo?.envVarNames).toEqual(names.slice(0, MAX_ENV_VARS));
  await expect(t.mutation(api.system.updateImportStatus, {
    ...args, importInfo: { envVarNames: names },
  })).rejects.toThrow();
  await expect(t.mutation(api.system.updateImportStatus, {
    ...args, importInfo: { envVarNames: ["A".repeat(MAX_ENV_KEY_LENGTH + 1)] },
  })).rejects.toThrow();
});

it("quietly ignores status updates while deletion is in progress", async () => {
  const { t, projectId, args } = await setup();
  await t.run((ctx) => ctx.db.patch("projects", projectId, { deletingAt: 1, importStatus: "importing" }));
  for (const status of ["completed", "failed"] as const) {
    await expect(t.mutation(api.system.updateImportStatus, { ...args, status })).resolves.toBeNull();
  }
  const project = await t.run((ctx) => ctx.db.get("projects", projectId));
  expect(project?.importStatus).toBe("importing");
  expect(project?.importInfo).toBeUndefined();
  expect(project?.updatedAt).toBe(0);
});

it("stores why an import failed, and clears it when the status changes", async () => {
  const { t, projectId, args } = await setup();
  const status = { internalKey: args.internalKey, projectId };
  await t.mutation(api.system.updateImportStatus, { ...status, status: "failed", error: "No such repository" });
  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importError).toBe("No such repository");
  await t.mutation(api.system.updateImportStatus, args);
  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importError).toBeUndefined();
});

it("keeps the skipped files, up to the listed cap", async () => {
  const { t, projectId, args } = await setup();
  const importInfo = { envVarNames: [], skippedFiles: ["data/big.json"], skippedCount: 1 };
  await t.mutation(api.system.updateImportStatus, { ...args, importInfo });
  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importInfo).toEqual(importInfo);
  await expect(t.mutation(api.system.updateImportStatus, {
    ...args, importInfo: { envVarNames: [], skippedFiles: Array.from({ length: 51 }, (_, i) => `f${i}`) },
  })).rejects.toThrow();
});

it("caps stored skipped paths and the failure text", async () => {
  const { t, projectId, args } = await setup();
  const path = "p".repeat(MAX_SKIPPED_FILE_PATH_LENGTH + 20);
  await t.mutation(api.system.updateImportStatus, {
    ...args, importInfo: { envVarNames: [], skippedFiles: [path], skippedCount: 1 },
  });
  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importInfo?.skippedFiles).toEqual([
    path.slice(0, MAX_SKIPPED_FILE_PATH_LENGTH),
  ]);
  const error = "e".repeat(MAX_IMPORT_ERROR_LENGTH + 20);
  await t.mutation(api.system.updateImportStatus, {
    internalKey: args.internalKey, projectId, status: "failed", error,
  });
  expect((await t.run((ctx) => ctx.db.get("projects", projectId)))?.importError).toBe(
    error.slice(0, MAX_IMPORT_ERROR_LENGTH),
  );
});
