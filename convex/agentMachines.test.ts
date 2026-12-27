// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AGENT_MACHINE_TTL_MS } from "../src/features/agent-machine/machine";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const [ALICE, BOB] = ["user_alice", "user_bob"];

beforeEach(() => { vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey); vi.useFakeTimers(); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

const setup = async () => {
  const t = convexTest(schema, modules);
  const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "App", ownerId: ALICE, updatedAt: 0 }));
  const owner = { internalKey, ownerId: ALICE, projectId };
  const make = async () => {
    const machineId = await t.mutation(api.agentMachines.reserve, { ...owner, provider: "e2b" });
    expect(await t.mutation(api.agentMachines.recordOpen, { internalKey, machineId, sandboxId: "box" })).toBe(true);
    return machineId;
  };
  const due = async () => (await t.query(api.agentMachines.listDue, { internalKey, all: false })).map(({ _id }) => _id);
  return { t, projectId, owner, make, due };
};

test("only its owner sees a machine, without where it is", async () => {
  const { t, projectId, make } = await setup();
  await make();
  const [machine, ...others] = await t.withIdentity({ subject: ALICE }).query(api.agentMachines.list, {});
  expect(others).toEqual([]);
  expect(Object.keys(machine).sort()).toEqual(["deleteAt", "lastUsedAt", "projectId", "projectName"]);
  expect(machine.projectId).toBe(projectId);
  expect(await t.withIdentity({ subject: BOB }).query(api.agentMachines.list, {})).toEqual([]);
  await expect(t.query(api.agentMachines.list, {})).rejects.toThrow();
});

test("everything else needs our server's key, and the project's owner", async () => {
  const { t, owner, make } = await setup();
  const machineId = await make();
  const calls = [
    (key: string) => t.query(api.agentMachines.find, { ...owner, internalKey: key }),
    (key: string) => t.mutation(api.agentMachines.reserve, { ...owner, internalKey: key, provider: "e2b" }),
    (key: string) => t.mutation(api.agentMachines.recordOpen, { internalKey: key, machineId, sandboxId: "x" }),
    (key: string) => t.mutation(api.agentMachines.recordSignIn, { internalKey: key, machineId, signedIn: true }),
    (key: string) => t.mutation(api.agentMachines.beginDelete, { ...owner, internalKey: key }),
    (key: string) => t.query(api.agentMachines.listDue, { internalKey: key, all: true }),
    (key: string) => t.mutation(api.agentMachines.recordDelete, { internalKey: key, machineId, isDeleted: true }),
  ];
  for (const call of calls) await expect(call("wrong")).rejects.toThrow();
  for (const ref of [api.agentMachines.find, api.agentMachines.beginDelete] as const) {
    await expect(ref === api.agentMachines.find ? t.query(api.agentMachines.find, { ...owner, ownerId: BOB }) : t.mutation(api.agentMachines.beginDelete, { ...owner, ownerId: BOB })).rejects.toThrow();
  }
  expect(await t.query(api.agentMachines.find, owner)).toMatchObject({ _id: machineId, sandboxId: "box" });
});

test("two weeks without use make it due, and each use starts them again", async () => {
  const { t, owner, make, due } = await setup();
  const machineId = await make();
  vi.advanceTimersByTime(AGENT_MACHINE_TTL_MS - 1);
  expect(await due()).toEqual([]);
  await t.mutation(api.agentMachines.recordOpen, { internalKey, machineId, sandboxId: "box" });
  vi.advanceTimersByTime(AGENT_MACHINE_TTL_MS - 1);
  expect(await due()).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(await due()).toEqual([machineId]);
  // Out of use from then on, so that the sweep's kill can't meet a sign-in.
  expect(await t.query(api.agentMachines.find, owner)).toBeNull();
  expect(await t.mutation(api.agentMachines.recordOpen, { internalKey, machineId, sandboxId: "box" })).toBe(false);
});

test("a start that never finished is due after ten minutes", async () => {
  const { t, owner, due } = await setup();
  const machineId = await t.mutation(api.agentMachines.reserve, { ...owner, provider: "e2b" });
  expect(await due()).toEqual([]);
  vi.advanceTimersByTime(10 * 60_000);
  expect(await due()).toEqual([machineId]);
});

test("a machine goes with its project", async () => {
  const { t, projectId, make, due } = await setup();
  const machineId = await make();
  await t.withIdentity({ subject: ALICE }).mutation(api.projects.remove, { id: projectId as Id<"projects"> });
  expect(await due()).toEqual([machineId]);
});
