// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import { SENDING_LIMIT_MS } from "./hosting";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const ALICE = "user_alice";
const BOB = "user_bob";
const internalKey = "test-internal-key";
const KEY = {
  secretRef: "SEALED-ref", kekProvider: "SEALED-provider", kekKeyId: "SEALED-kek", wrappedDek: "SEALED-dek",
  ciphertext: "SEALED-ct", iv: "SEALED-iv", authTag: "SEALED-tag", fingerprint: "SEALED-print", maskedPreview: "••••1234",
};

async function setup() {
  const t = convexTest(schema, modules);
  const projectId = await t.run((ctx) => ctx.db.insert("projects", { name: "p", ownerId: ALICE, updatedAt: 0 }));
  const connect = (accountId = "team_1", userId = ALICE) =>
    t.mutation(api.hosting.connect, { internalKey, userId, accountId, accountName: accountId, teamId: accountId, ...KEY });
  const begin = (attemptId: string, accountId = "team_1", userId = ALICE) =>
    t.mutation(api.hosting.begin, { internalKey, userId, projectId, attemptId, accountId, sendsSecrets: false });
  const advance = (attemptId: string, change: object, userId = ALICE) =>
    t.mutation(api.hosting.advance, { internalKey, userId, projectId, attemptId, change });
  const alice = t.withIdentity({ subject: ALICE });
  return { t, projectId, connect, begin, advance, alice, bob: t.withIdentity({ subject: BOB }), get: () => alice.query(api.hosting.get, { projectId }) };
}
const code = (value: string) => ({ data: { code: value } });

beforeEach(() => vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test("another user is refused by every function and changes nothing", async () => {
  const { t, projectId, connect, begin, advance, bob, get } = await setup();
  await connect();
  await begin("a");
  const before = await get();
  const asBob = { internalKey, userId: BOB, projectId };

  for (const refused of [
    () => bob.query(api.hosting.get, { projectId }),
    () => t.query(api.hosting.getForServer, asBob),
    () => begin("b", "team_1", BOB),
    () => advance("a", { state: "failed" }, BOB),
    () => t.mutation(api.hosting.forget, { ...asBob, attemptId: "a" }),
  ]) await expect(refused()).rejects.toMatchObject(code("FORBIDDEN"));
  await bob.mutation(api.hosting.disconnect, {});
  expect(await get()).toEqual(before);
});

test("signed-out callers and a wrong internal key are refused", async () => {
  const { t, projectId } = await setup();
  await expect(t.query(api.hosting.get, { projectId })).rejects.toThrow();
  await expect(t.mutation(api.hosting.disconnect, {})).rejects.toThrow();
  const wrong = { internalKey: "wrong", userId: ALICE };
  await expect(t.query(api.hosting.getForServer, { ...wrong, projectId })).rejects.toMatchObject(code("UNAUTHENTICATED"));
  await expect(t.mutation(api.hosting.connect, { ...wrong, accountId: "a", accountName: "a", ...KEY })).rejects.toMatchObject(code("UNAUTHENTICATED"));
});

test("the browser never gets the sealed token or the host's ids", async () => {
  const { connect, begin, advance, get } = await setup();
  await connect();
  await begin("a");
  await advance("a", { hostProjectId: "prj_1", hostProjectName: "shop", state: "building", deploymentId: "dpl_1" });
  const seen = await get();
  expect(JSON.stringify(seen)).not.toMatch(/SEALED|prj_1|dpl_1/);
  expect(seen).toMatchObject({ account: { accountName: "team_1" }, site: { state: "building", hostProjectName: "shop", inThisAccount: true } });
});

test("one publish at a time, until it is over or its server must be gone", async () => {
  vi.useFakeTimers({ now: 1_000_000 });
  const { begin, advance } = await setup();
  await begin("a");
  await expect(begin("b")).rejects.toMatchObject(code("CONFLICT"));
  vi.setSystemTime(1_000_000 + SENDING_LIMIT_MS);
  await begin("b");
  // The one that was given up says nothing any more.
  await advance("a", { state: "failed", errorCode: "internal" });
  await expect(begin("c")).rejects.toMatchObject(code("CONFLICT"));
  await advance("b", { state: "failed", errorCode: "host_limit" });
  await begin("c");
});

test("an update that fails keeps the address and the host's project", async () => {
  const { begin, advance, get } = await setup();
  expect(await begin("a")).toEqual({});
  await advance("a", { hostProjectId: "prj_1", state: "building" });
  await advance("a", { state: "ready", address: "https://shop.vercel.app" });
  expect(await begin("b")).toEqual({ hostProjectId: "prj_1" });
  await advance("b", { state: "failed", errorCode: "build_failed" });
  expect((await get()).site).toMatchObject({ state: "failed", errorCode: "build_failed", live: { address: "https://shop.vercel.app" } });
});

test("another account gets a new site, and disconnecting keeps what is published", async () => {
  const { connect, begin, advance, alice, get } = await setup();
  await connect();
  await begin("a");
  await advance("a", { hostProjectId: "prj_1", state: "ready", address: "https://shop.vercel.app" });
  await alice.mutation(api.hosting.disconnect, {});
  expect(await get()).toMatchObject({ account: null, site: { inThisAccount: false, live: { address: "https://shop.vercel.app" } } });
  await connect("team_2");
  expect((await get()).site?.inThisAccount).toBe(false);
  expect(await begin("b", "team_2")).toEqual({});
});

test("a new token replaces the old one", async () => {
  const { t, connect } = await setup();
  await connect("team_1");
  await connect("team_2");
  await connect("team_1", BOB);
  const rows = await t.run((ctx) => ctx.db.query("hostingConnections").collect());
  expect(rows.map(({ userId, accountId }) => [userId, accountId])).toEqual([[ALICE, "team_2"], [BOB, "team_1"]]);
});

test("nothing is saved for a deleted account, and free text is refused as an error code", async () => {
  const { t, begin, advance } = await setup();
  await t.run((ctx) => ctx.db.insert("users", { clerkUserId: BOB, updatedAt: 0, deletedAt: 1 } as never));
  await expect(t.mutation(api.hosting.connect, { internalKey, userId: BOB, accountId: "a", accountName: "a", ...KEY })).rejects.toMatchObject(code("NOT_FOUND"));
  await begin("a");
  await expect(advance("a", { errorCode: "Bad token vcp_123" })).rejects.toMatchObject(code("INVALID_ARGUMENT"));
});


test("knows whether one of the caller's own apps is live at their address", async () => {
  const { t, alice, bob, connect, begin, advance } = await setup();
  await expect(t.query(api.hosting.hasLiveSite, {})).rejects.toThrow();
  await connect();
  await begin("a");
  expect(await alice.query(api.hosting.hasLiveSite, {})).toBe(false);
  await advance("a", { hostProjectId: "prj_1", state: "ready", address: "https://shop.vercel.app" });
  expect(await alice.query(api.hosting.hasLiveSite, {})).toBe(true);
  expect(await bob.query(api.hosting.hasLiveSite, {})).toBe(false);
});
