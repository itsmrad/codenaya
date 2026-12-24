// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "setup-test-key";
beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey));
afterEach(() => vi.unstubAllEnvs());

async function setup(settings?: Doc<"projects">["settings"]) {
  const t = convexTest(schema, modules);
  const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId: "alice", updatedAt: 0, settings }));
  const saved = async () => (await t.run((ctx) => ctx.db.get("projects", projectId)))?.settings;
  return { t, projectId, saved, alice: t.withIdentity({ subject: "alice" }), bob: t.withIdentity({ subject: "bob" }) };
}

const commands = { installCommand: "pnpm install", devCommand: "pnpm dev", buildCommand: "pnpm build", port: 5000 };

describe("projects.updateSettings", () => {
  it("saves the owner's commands as theirs, and nothing at all when every field is empty", async () => {
    const { alice, projectId, saved } = await setup({ devCommand: "old", setBy: "agent", workedAt: 1 });
    await alice.mutation(api.projects.updateSettings, { id: projectId, settings: { ...commands, devCommand: " pnpm dev " } });
    expect(await saved()).toEqual({ ...commands, setBy: "user" });
    await alice.mutation(api.projects.updateSettings, { id: projectId, settings: { devCommand: " " } });
    expect(await saved()).toBeUndefined();
  });

  it("refuses another user and a signed-out caller", async () => {
    const { t, bob, projectId, saved } = await setup();
    await expect(bob.mutation(api.projects.updateSettings, { id: projectId, settings: commands })).rejects.toThrow(/Unauthorized/);
    await expect(t.mutation(api.projects.updateSettings, { id: projectId, settings: commands })).rejects.toThrow();
    expect(await saved()).toBeUndefined();
  });

  it.each([
    { devCommand: "a\nb" },
    { port: 4000 },
    { devCommand: "x".repeat(501) },
    { devCommand: `STRIPE=sk_live_${"a1".repeat(12)} npm start` },
  ])("refuses unusable commands", async (settings) => {
    const { alice, projectId, saved } = await setup();
    await expect(alice.mutation(api.projects.updateSettings, { id: projectId, settings })).rejects.toThrow(/INVALID_ARGUMENT/);
    expect(await saved()).toBeUndefined();
  });
});

describe("projectSetup.saveTested", () => {
  it("saves over nothing, an ignored old override and the agent's earlier setup", async () => {
    for (const before of [undefined, { devCommand: "old" }, { devCommand: "old", setBy: "agent" as const }]) {
      const { t, projectId, saved } = await setup(before);
      expect(await t.mutation(api.projectSetup.saveTested, { internalKey, projectId, setup: commands })).toBe("saved");
      expect(await saved()).toEqual({ ...commands, setBy: "agent", workedAt: expect.any(Number) });
    }
  });

  it("never replaces the owner's own setup", async () => {
    const own = { devCommand: "npm run mine", setBy: "user" as const };
    const { t, projectId, saved } = await setup(own);
    expect(await t.mutation(api.projectSetup.saveTested, { internalKey, projectId, setup: commands })).toBe("set_by_user");
    expect(await saved()).toEqual(own);
  });

  it("refuses a wrong key, bad commands and a project being deleted", async () => {
    const { t, projectId, saved } = await setup();
    await expect(t.mutation(api.projectSetup.saveTested, { internalKey: "wrong", projectId, setup: commands })).rejects.toThrow();
    await expect(t.mutation(api.projectSetup.saveTested, { internalKey, projectId, setup: { port: 4000 } })).rejects.toThrow(/INVALID_ARGUMENT/);
    await t.run((ctx) => ctx.db.patch("projects", projectId, { deletingAt: 1 }));
    await expect(t.mutation(api.projectSetup.saveTested, { internalKey, projectId, setup: commands })).rejects.toThrow(/NOT_FOUND/);
    expect(await saved()).toBeUndefined();
  });
});

describe("projectSetup.recordWorked", () => {
  it("notes when the saved setup last worked, keeping whose it is", async () => {
    const { t, projectId, saved } = await setup({ ...commands, setBy: "user" });
    await t.mutation(api.projectSetup.recordWorked, { internalKey, projectId, setup: commands });
    expect(await saved()).toEqual({ ...commands, setBy: "user", workedAt: expect.any(Number) });
  });

  it("leaves a setup that changed since, and refuses a wrong key", async () => {
    const { t, projectId, saved } = await setup({ devCommand: "newer", setBy: "user" });
    await t.mutation(api.projectSetup.recordWorked, { internalKey, projectId, setup: commands });
    await expect(t.mutation(api.projectSetup.recordWorked, { internalKey: "wrong", projectId, setup: { devCommand: "newer" } })).rejects.toThrow();
    expect(await saved()).toEqual({ devCommand: "newer", setBy: "user" });
  });
});
