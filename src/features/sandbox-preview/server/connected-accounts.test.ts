/// <reference types="vite/client" />
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";

import { convexTest, type TestConvex } from "convex-test";
import type { FunctionArgs } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** E2B's side: a key opens the account it belongs to, and both accounts may use the same sandbox id. */
const e2b = vi.hoisted(() => {
  type Row = { metadata: Record<string, string>; state: "running" | "paused"; endAt: Date };
  type Opts = { apiKey: string; metadata?: Record<string, string>; query?: { metadata?: Record<string, string>; state?: string[] }; sandboxId?: string; nextToken?: string };
  class NotFound extends Error {}
  class Unauthorized extends Error {}
  class Timeout extends Error {}
  const accounts = new Map<string, Map<string, Row>>();
  /** What a key's requests fail with. */
  const failures = new Map<string, Error>();
  const calls: string[] = [];
  const timeouts: unknown[] = [];
  const request = (what: string, opts: Opts, id = "") => {
    calls.push(`${what} ${opts.apiKey} ${id}`.trim());
    timeouts.push((opts as { requestTimeoutMs?: number }).requestTimeoutMs);
    const failure = failures.get(opts.apiKey);
    if (failure) {
      // The SDK tells its logger the status of a failed response.
      (opts as { logger?: { error(message: string, status: number): void } }).logger?.error("Response:", Number.parseInt(failure.message) || 0);
      throw failure;
    }
    return accounts.get(opts.apiKey)!;
  };
  const find = (what: string, opts: Opts, id: string) => {
    const row = request(what, opts, id).get(id);
    if (!row) throw new NotFound("not found");
    return row;
  };
  const Sandbox = Object.assign(
    vi.fn(function (opts: Opts) { return { sandboxId: opts.sandboxId, getInfo: async () => find("get", opts, opts.sandboxId!) }; }),
    {
      connect: vi.fn(async (id: string, opts: Opts) => {
        find("connect", opts, id);
        return { sandboxId: id, getInfo: async () => find("get", opts, id) };
      }),
      getFullInfo: vi.fn(async (id: string, opts: Opts) => find("get", opts, id)),
      kill: vi.fn(async (id: string, opts: Opts) => request("kill", opts, id).delete(id)),
      // One sandbox a page.
      list: vi.fn((opts: Opts) => {
        const pages = {
          nextToken: undefined as string | undefined,
          nextItems: async () => {
            const start = Number(opts.nextToken ?? 0);
            const found = [...request("list", opts)].filter(([, row]) => opts.query!.state!.includes(row.state) &&
              Object.entries(opts.query!.metadata!).every(([key, value]) => row.metadata[key] === value));
            if (start + 1 < found.length) pages.nextToken = String(start + 1);
            return found.slice(start, start + 1).map(([sandboxId, row]) => ({ sandboxId, ...row }));
          },
        };
        return pages;
      }),
    },
  );
  return { accounts, failures, calls, timeouts, Sandbox, NotFound, Unauthorized, Timeout };
});
const mocks = vi.hoisted(() => ({ convex: undefined as unknown, auth: vi.fn() }));

vi.mock("e2b", () => ({
  Sandbox: e2b.Sandbox, SandboxNotFoundError: e2b.NotFound, AuthenticationError: e2b.Unauthorized, TimeoutError: e2b.Timeout,
  RateLimitError: class extends Error {}, CommandExitError: class extends Error {},
}));
vi.mock("@/lib/convex-client", () => ({
  convex: new Proxy({}, { get: (_target, name: string) => Reflect.get(mocks.convex as object, name) }),
}));
vi.mock("@/features/auth/server/require-user-id", () => ({ requireUserId: mocks.auth }));

import { DELETE, GET, PATCH, POST } from "@/app/api/sandbox/[sandboxId]/route";
import { POST as boot } from "@/app/api/sandbox/route";
import { sealProviderKey } from "@/features/ai-providers/server/sealed-key";
import { clearDekCache, resetSecretSealer } from "@/features/integrations/server/crypto";
import { resetRateLimits } from "@/lib/rate-limit";

import { api, internal } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import schema from "../../../../convex/schema";
import { openUserConnections, replaceConnectionKey, sweepRemovedConnections } from "./connected-accounts";
import { CONNECTION_TAG, EXPIRY_TAG } from "./provider/account";
import { killRevokedRuntimes, retryKillLater } from "./runtime-fence";
import { forgetSandbox, getOwnedSandbox, rememberSandbox, requestReinstall } from "./sandbox-registry";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const MINUTE = 60_000;

type Connection = Id<"sandboxConnections">;
let t: TestConvex<typeof schema>;
/** Alice's on the account of `key-a`, Bob's on that of `key-b`. */
let alices: Connection;
let bobs: Connection;

const sealed = (key: string) => sealProviderKey(key, "sandboxConnections");
const connect = async (userId: string, key: string) =>
  t.mutation(api.sandboxConnections.create, { internalKey, userId, provider: "e2b", label: "Mine", ...(await sealed(key)) });
const rowOf = (id: Connection) => t.run((ctx) => ctx.db.get("sandboxConnections", id));
const beginRemoval = (connectionId: Connection, userId = ALICE) =>
  t.mutation(api.sandboxConnections.beginRemoval, { internalKey, userId, connectionId });

/** A sandbox running on `key`'s account, as `connection` started it. */
const start = (key: string, connection: Connection, id: string, userId = ALICE, state: "running" | "paused" = "running") =>
  e2b.accounts.get(key)!.set(id, {
    metadata: { [CONNECTION_TAG]: connection, [EXPIRY_TAG]: String(Date.now() + 60 * MINUTE), userId },
    state, endAt: new Date(Date.now() + 60 * MINUTE),
  });
const idsOn = (key: string) => [...e2b.accounts.get(key)!.keys()];
const callsWith = (key: string) => e2b.calls.filter((call) => call.split(" ")[1] === key);

const project = (ownerId = ALICE) => t.run((ctx) => ctx.db.insert("projects", { name: "p", ownerId, updatedAt: 0 }));
const revoke = (sandboxId: string, projectId?: Id<"projects">) =>
  t.run((ctx) => ctx.db.insert("runtimeHandles", { projectId, sandboxId, generation: 0, state: "stale" }));
const handles = () => t.run(async (ctx) => (await ctx.db.query("runtimeHandles").collect()).map(({ sandboxId, state }) => `${sandboxId} ${state}`));

const DEAD_KEY = () => new e2b.Unauthorized("401: no such key");
const errors = vi.fn();

beforeEach(async () => {
  // Only the clock: Convex and the sealer still wait on real timers.
  vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.stubEnv("CODENAYA_KEK_PROVIDER", "local");
  vi.stubEnv("CODENAYA_LOCAL_KEK", randomBytes(32).toString("base64"));
  vi.stubEnv("SANDBOX_USER_ACCOUNTS", "true");
  vi.stubEnv("E2B_API_KEY", "key-ours");
  for (const unset of ["E2B_ACCESS_TOKEN", "E2B_SANDBOX_URL", "E2B_DEBUG"]) vi.stubEnv(unset, "");
  resetSecretSealer();
  clearDekCache();
  resetRateLimits();
  errors.mockReset();
  for (const method of ["error", "warn", "log"] as const) vi.spyOn(console, method).mockImplementation(errors);

  e2b.calls.length = e2b.timeouts.length = 0;
  e2b.failures.clear();
  e2b.accounts.clear();
  for (const key of ["key-ours", "key-a", "key-b", "key-c"]) e2b.accounts.set(key, new Map());

  t = convexTest(schema, modules);
  mocks.convex = t;
  alices = await connect(ALICE, "key-a");
  bobs = await connect(BOB, "key-b");
});
afterEach(() => {
  // No key in any log line, however the error was printed.
  expect(inspect(errors.mock.calls, { depth: null, showHidden: true })).not.toMatch(/key-(a|b|c|ours)\b/);
  for (const id of [`e2b~${alices}:same`, `e2b~${bobs}:same`, "same"]) forgetSandbox(id);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("finding a sandbox by its id", () => {
  beforeEach(() => {
    start("key-a", alices, "same");
    start("key-b", bobs, "same", BOB);
    start("key-ours", alices, "same");
  });

  it("opens the user's own connection, and no other account with that native id", async () => {
    expect(await getOwnedSandbox(`e2b~${alices}:same`, ALICE)).toMatchObject({ id: "same", account: alices });
    expect(callsWith("key-a")).toHaveLength(e2b.calls.length);
  });

  it("answers another user's id, an unknown connection and a malformed id alike, asking E2B nothing", async () => {
    // Alice can write any metadata on her own account, so it never decides whose it is.
    e2b.accounts.get("key-b")!.get("same")!.metadata.userId = ALICE;
    const ids = [`e2b~${bobs}:same`, "e2b~nope:same", `blaxel~${alices}:same`, `e2b~${alices}:`, `e2b~${alices}x:same`];
    const answers = await Promise.all(ids.flatMap((sandboxId) => {
      mocks.auth.mockResolvedValue({ userId: ALICE, unauthorized: null });
      const at = { params: Promise.resolve({ sandboxId }) };
      const to = (method: string, body?: string) => new Request("http://localhost/api/sandbox/x", { method, body });
      return [
        GET(to("GET"), at),
        DELETE(to("DELETE"), at),
        POST(to("POST", '{"action":"recover-esbuild"}'), at),
        PATCH(to("PATCH", JSON.stringify({ files: [{ path: "a", content: "x" }] })), at),
      ];
    }));
    for (const answer of answers) {
      expect(answer.status).toBe(404);
      expect(await answer.json()).toEqual({ error: "Sandbox not found", code: "sandbox_gone" });
    }
    expect(e2b.calls).toEqual([]);
    expect(await handles()).toEqual([]);
  });

  it("tells an open tab whether a preview on the user's account still runs, by reads only", async () => {
    mocks.auth.mockResolvedValue({ userId: ALICE, unauthorized: null });
    const check = () => GET(new Request("http://localhost/api/sandbox/x"), { params: Promise.resolve({ sandboxId: `e2b~${alices}:same` }) });
    expect(await (await check()).json()).toEqual({ status: "running", endsInMs: 60 * MINUTE });

    e2b.accounts.get("key-a")!.delete("same");
    expect((await check()).status).toBe(404);
    e2b.failures.set("key-a", DEAD_KEY());
    expect((await check()).status).toBe(502);
    expect(new Set(e2b.calls)).toEqual(new Set(["get key-a same"]));
  });

  it("doesn't know the user's own connection by another spelling of its id, which Convex accepts", async () => {
    mocks.convex = {
      query: (ref: typeof api.sandboxConnections.getSealed, args: FunctionArgs<typeof ref>) =>
        t.query(ref, { ...args, connectionId: alices }),
      mutation: t.mutation,
    };
    mocks.auth.mockResolvedValue({ userId: ALICE, unauthorized: null });
    expect(await getOwnedSandbox("e2b~other:same", ALICE)).toBeNull();
    const response = await DELETE(new Request("http://localhost/api/sandbox/x", { method: "DELETE" }), { params: Promise.resolve({ sandboxId: "e2b~other:same" }) });
    expect(response.status).toBe(404);
    expect(e2b.calls).toEqual([]);
  });

  it("knows none while connected accounts are off", async () => {
    vi.stubEnv("SANDBOX_USER_ACCOUNTS", "");
    expect(await getOwnedSandbox(`e2b~${alices}:same`, ALICE)).toBeNull();
    expect(await openUserConnections(ALICE)).toEqual([]);
    expect(e2b.calls).toEqual([]);
  });

  it("fails when the saved key can't be opened, without looking on ours", async () => {
    await t.run((ctx) => ctx.db.patch("sandboxConnections", alices, { ciphertext: "AAAA" }));
    await expect(getOwnedSandbox(`e2b~${alices}:same`, ALICE)).rejects.toThrow("saved key could not be opened");
    expect(e2b.calls).toEqual([]);
  });

  it("stops at the connection's removal, for a cached handle after 5 minutes", async () => {
    const id = `e2b~${alices}:same`;
    const handle = await getOwnedSandbox(id, ALICE);
    expect(await getOwnedSandbox(id, ALICE)).toBe(handle);
    expect(await getOwnedSandbox(id, BOB)).toBeNull();

    await beginRemoval(alices);
    vi.advanceTimersByTime(5 * MINUTE);
    expect(await getOwnedSandbox(id, ALICE)).toBeNull();
  });

  it("keeps a booting sandbox's reinstall when it opens the account again", async () => {
    const id = `e2b~${alices}:same`;
    const reinstall = vi.fn();
    const booted = (await getOwnedSandbox(id, ALICE))!;
    rememberSandbox(booted, ALICE, reinstall);
    vi.advanceTimersByTime(5 * MINUTE);
    const again = await getOwnedSandbox(id, ALICE);
    expect(again).not.toBe(booted);
    expect(requestReinstall(id)).toBe(true);
    expect(reinstall).toHaveBeenCalledOnce();
  });

  it("drops the handle in time when the boot ends while the account is being opened again", async () => {
    const id = `e2b~${alices}:same`;
    const booted = (await getOwnedSandbox(id, ALICE))!;
    rememberSandbox(booted, ALICE, vi.fn());
    vi.advanceTimersByTime(5 * MINUTE);
    e2b.Sandbox.connect.mockImplementationOnce(async (sandboxId) => {
      rememberSandbox(booted, ALICE);
      return { sandboxId, getInfo: async () => e2b.accounts.get("key-a")!.get("same")! };
    });
    const setTimer = vi.spyOn(globalThis, "setTimeout");
    expect(await getOwnedSandbox(id, ALICE)).not.toBe(booted);
    expect(requestReinstall(id)).toBe(false);
    // Only the clock is fake here, so its timer is run by hand.
    const [drop] = setTimer.mock.calls.findLast(([, delay]) => delay === 5 * MINUTE)!;
    (drop as () => void)();
    const { __codenayaSandboxes } = globalThis as { __codenayaSandboxes?: Map<string, unknown> };
    expect(__codenayaSandboxes!.has(id)).toBe(false);
  });

  it("opens every connection of the user to look for a preview, and skips one it can't open", async () => {
    const second = await connect(ALICE, "key-c");
    expect((await openUserConnections(ALICE)).map(({ account }) => account)).toEqual([alices, second]);
    await t.run((ctx) => ctx.db.patch("sandboxConnections", alices, { ciphertext: "AAAA" }));
    expect((await openUserConnections(ALICE)).map(({ account }) => account)).toEqual([second]);
  });
});

describe("DELETE on the user's own account", () => {
  const remove = async (sandboxId: string, userId = ALICE) => {
    mocks.auth.mockResolvedValue({ userId, unauthorized: null });
    const response = await DELETE(new Request("http://localhost/api/sandbox/x", { method: "DELETE" }), { params: Promise.resolve({ sandboxId }) });
    return { status: response.status, body: await response.json() };
  };

  it("kills the sandbox there, without connecting, which would extend its life", async () => {
    start("key-a", alices, "same");
    expect(await remove(`e2b~${alices}:same`)).toEqual({ status: 200, body: { success: true } });
    expect(e2b.calls).toEqual(["get key-a same", "kill key-a same", "get key-a same"]);
    expect((await remove(`e2b~${alices}:same`)).status).toBe(404);
  });

  it("reports a failed kill as a failure, and the sweep retries it until it works", async () => {
    start("key-a", alices, "same");
    e2b.failures.set("key-a", new TypeError("fetch failed"));
    expect(await remove(`e2b~${alices}:same`)).toEqual({ status: 502, body: { success: false, error: "The sandbox could not be stopped" } });
    expect(await handles()).toEqual([`e2b~${alices}:same stale`]);

    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 1 });
    // However old: E2B not answering says nothing about the sandbox.
    vi.advanceTimersByTime(24 * 60 * MINUTE);
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 1 });
    expect(await handles()).toEqual([`e2b~${alices}:same revoke_failed`]);

    e2b.failures.clear();
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 0 });
    expect(idsOn("key-a")).toEqual([]);
    expect(await handles()).toEqual([]);
  });

  it("records nothing for another user's sandbox, even when the lookup itself fails", async () => {
    start("key-b", bobs, "same", BOB);
    const projectId = await project(BOB);
    await t.run((ctx) => ctx.db.insert("runtimeHandles", { projectId, sandboxId: `e2b~${bobs}:same`, generation: 0, state: "running" }));
    mocks.convex = {
      query: async () => { throw new Error("Convex unavailable"); },
      mutation: t.mutation,
    };
    expect((await remove(`e2b~${bobs}:same`)).status).toBe(502);
    expect(await handles()).toEqual([`e2b~${bobs}:same running`]);
  });

  it("records it too when a boot fails on the sandbox it resumed", async () => {
    start("key-a", alices, "same");
    mocks.auth.mockResolvedValue({ userId: ALICE, unauthorized: null });
    // The kill is accepted, but the sandbox stays.
    e2b.Sandbox.kill.mockResolvedValueOnce(true);
    const body = JSON.stringify({ files: [{ path: "index.html", content: "" }], resumeSandboxId: `e2b~${alices}:same` });
    const events = await (await boot(new Request("http://localhost/api/sandbox", { method: "POST", body }))).text();
    expect(events).toContain('"type":"error"');
    expect(await handles()).toEqual([`e2b~${alices}:same stale`]);
  });

  it("leaves ours to expire, as before", async () => {
    await retryKillLater({ provider: "e2b", id: "same" });
    expect(await handles()).toEqual([]);
  });
});

describe("revoked runtimes on connected accounts", () => {
  it("bounds every kill, on ours too", async () => {
    start("key-a", alices, "same");
    await revoke(`e2b~${alices}:same`);
    await revoke("e2b:sbx_ours");
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 0 });
    expect(e2b.timeouts).toHaveLength(4);
    for (const timeout of e2b.timeouts) expect(timeout).toBe(15_000);
  });

  it("still reaches a sandbox while its connection is being removed", async () => {
    start("key-a", alices, "same", ALICE, "paused");
    await revoke(`e2b~${alices}:same`);
    await beginRemoval(alices);
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 0 });
    expect(idsOn("key-a")).toEqual([]);
  });

  it.each([
    ["a dead key", () => { e2b.failures.set("key-a", DEAD_KEY()); }],
    ["a blocked account", () => { e2b.failures.set("key-a", new Error("403: blocked")); }],
    ["an id E2B refuses", () => { e2b.failures.set("key-a", new Error("400: invalid sandbox id")); }],
    ["an account that must pay", () => { e2b.failures.set("key-a", new Error("402: payment required")); }],
    ["a removed connection", async () => { await t.run((ctx) => ctx.db.delete("sandboxConnections", alices)); }],
    ["a key that can't be opened", async () => { await t.run((ctx) => ctx.db.patch("sandboxConnections", alices, { ciphertext: "AAAA" })); }],
  ])("%s blocks the project only for as long as the sandbox can live", async (_what, breakIt) => {
    start("key-a", alices, "same");
    const projectId = await project();
    await revoke(`e2b~${alices}:same`, projectId);
    await breakIt();
    const boot = async () => {
      const args = { internalKey, projectId, ownerId: ALICE, sandboxId: "e2b:sbx_new", generation: 0, replacesPreviews: true };
      return t.mutation(api.runtimeHandles.admitRuntime, { internalKey, handleId: await t.mutation(api.runtimeHandles.registerRuntime, args) });
    };

    vi.advanceTimersByTime(69 * MINUTE);
    expect(await killRevokedRuntimes(internalKey, { projectId })).toMatchObject({ failed: 1 });
    expect(await boot()).toBe("blocked");

    vi.advanceTimersByTime(2 * MINUTE);
    await killRevokedRuntimes(internalKey, { projectId });
    expect(await boot()).toBe("admitted");
  });

  it.each([
    ["E2B doesn't answer", () => { e2b.failures.set("key-a", new TypeError("fetch failed")); }],
    ["E2B times out", () => { e2b.failures.set("key-a", new e2b.Timeout("timed out")); }],
    ["E2B throttles us", () => { e2b.failures.set("key-a", new Error("429: slow down")); }],
    ["Convex can't give us the connection", () => {
      mocks.convex = {
        query: async (ref: typeof api.sandboxConnections.getForCleanup, args: FunctionArgs<typeof ref>) => {
          // The handles are still listed.
          if (args.connectionId) throw new Error("Convex unavailable");
          return t.query(ref, args);
        },
        mutation: t.mutation,
      };
    }],
  ])("keeps retrying however old the sandbox is while %s", async (_what, breakIt) => {
    start("key-a", alices, "same");
    await revoke(`e2b~${alices}:same`);
    breakIt();
    vi.advanceTimersByTime(24 * 60 * MINUTE);
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 1 });
    expect(await handles()).toEqual([`e2b~${alices}:same revoke_failed`]);
  });

  it("gets to another user's sandbox behind 26 that a dead key keeps from being killed", async () => {
    e2b.failures.set("key-a", DEAD_KEY());
    for (let i = 0; i < 26; i++) await revoke(`e2b~${alices}:sbx_${i}`);
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 25 });
    vi.advanceTimersByTime(MINUTE);
    start("key-b", bobs, "same", BOB);
    await t.run((ctx) => ctx.db.insert("runtimeHandles", { sandboxId: `e2b~${bobs}:same`, generation: 0, state: "revoke_failed", triedAt: Date.now() }));

    vi.advanceTimersByTime(MINUTE);
    await killRevokedRuntimes(internalKey);
    vi.advanceTimersByTime(MINUTE);
    await killRevokedRuntimes(internalKey);
    expect(idsOn("key-b")).toEqual([]);
    expect(await handles()).toHaveLength(26);

    vi.advanceTimersByTime(70 * MINUTE);
    await killRevokedRuntimes(internalKey);
    await killRevokedRuntimes(internalKey);
    expect(await handles()).toEqual([]);
  });
});

describe("removing a connection", () => {
  it("stops all it started, paused ones and on every page, then deletes the key", async () => {
    for (const id of ["one", "two", "three"]) start("key-a", alices, id);
    start("key-a", alices, "paused", ALICE, "paused");
    e2b.accounts.get("key-a")!.set("their-own", { metadata: {}, state: "running", endAt: new Date() });
    start("key-b", bobs, "same", BOB);
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 0, waiting: 0 });
    expect(e2b.calls).toEqual([]);

    await beginRemoval(alices);
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 0, waiting: 1 });
    expect(idsOn("key-a")).toEqual(["their-own"]);
    expect(e2b.timeouts).not.toContain(undefined);

    vi.advanceTimersByTime(11 * MINUTE);
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 1, waiting: 0 });
    expect(await rowOf(alices)).toBeNull();
    expect(await rowOf(bobs)).not.toBeNull();
    expect(callsWith("key-b")).toEqual([]);
  });

  it("waits for a sandbox that was still starting", async () => {
    await beginRemoval(alices);
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 0, waiting: 1 });
    start("key-a", alices, "late");
    vi.advanceTimersByTime(10 * MINUTE);
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 0, waiting: 1 });
    expect(idsOn("key-a")).toEqual([]);
  });

  it("counts that wait from the start of a pass, which a start may land behind", async () => {
    await beginRemoval(alices);
    vi.advanceTimersByTime(9 * MINUTE);
    e2b.Sandbox.list.mockImplementationOnce(() => ({
      nextToken: undefined,
      nextItems: async () => {
        vi.advanceTimersByTime(2 * MINUTE);
        start("key-a", alices, "late");
        return [];
      },
    }));
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 0, waiting: 1 });
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 1, waiting: 0 });
    expect(idsOn("key-a")).toEqual([]);
  });

  it.each([
    ["dead key", DEAD_KEY()],
    ["provider that doesn't answer", new TypeError("fetch failed")],
  ])("gives up on a %s only once nothing it started can still run", async (_what, failure) => {
    start("key-a", alices, "same");
    e2b.failures.set("key-a", failure);
    await beginRemoval(alices);
    vi.advanceTimersByTime(70 * MINUTE);
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 0, waiting: 1 });
    expect(await rowOf(alices)).not.toBeNull();

    vi.advanceTimersByTime(MINUTE);
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 1, waiting: 0 });
    expect(await rowOf(alices)).toBeNull();
  });

  it("kills the rest when one kill fails, and keeps the key", async () => {
    for (const id of ["one", "two", "three"]) start("key-a", alices, id);
    await beginRemoval(alices);
    vi.advanceTimersByTime(11 * MINUTE);
    e2b.Sandbox.kill.mockResolvedValueOnce(true);
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 0, waiting: 1 });
    expect(idsOn("key-a")).toEqual(["one"]);
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 1, waiting: 0 });
  });

  it("spends a minute on a pass while E2B hangs, and at most 15 seconds of it on each kill", async () => {
    for (let i = 0; i < 25; i++) start("key-a", alices, `sbx_${i}`);
    await beginRemoval(alices);
    const startedAt = Date.now();
    const list = e2b.Sandbox.list.getMockImplementation()!;
    e2b.Sandbox.list.mockImplementationOnce((opts) => {
      vi.advanceTimersByTime(7_000);
      return list(opts);
    });
    const limits: number[] = [];
    const read = e2b.Sandbox.getFullInfo.getMockImplementation()!;
    e2b.Sandbox.getFullInfo.mockImplementation(async (_id, opts) => {
      const { requestTimeoutMs } = opts as { requestTimeoutMs?: number };
      const endsAt = Date.now() + (requestTimeoutMs ?? 60_000);
      limits.push(requestTimeoutMs!);
      // Five at a time, which all end together.
      await new Promise((resolve) => setImmediate(resolve));
      vi.setSystemTime(endsAt);
      throw new e2b.Timeout("timed out");
    });
    try {
      expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 0, waiting: 1 });
    } finally {
      e2b.Sandbox.getFullInfo.mockImplementation(read);
    }
    expect(limits).toEqual([15_000, 15_000, 15_000, 8_000].flatMap((limit) => Array(5).fill(limit)));
    expect(Date.now() - startedAt).toBe(60_000);
  });

  it("is not held up by another user who keeps connecting and removing", async () => {
    await beginRemoval(bobs, BOB);
    for (let minute = 1; minute <= 30; minute++) {
      for (let i = 0; i < 3; i++) await connect(ALICE, "key-a").then((id) => beginRemoval(id), () => {});
      vi.advanceTimersByTime(MINUTE);
      if (minute % 5 === 0) await sweepRemovedConnections(internalKey);
    }
    expect(await rowOf(bobs)).toBeNull();
    // Alice's live one, and what of hers waits: at most 10 together.
    expect((await t.run((ctx) => ctx.db.query("sandboxConnections").collect())).length).toBeLessThanOrEqual(10);
  });

  it("covers a deleted account, and one user's dead key doesn't hold up another's", async () => {
    start("key-a", alices, "same");
    start("key-b", bobs, "same", BOB);
    e2b.failures.set("key-a", DEAD_KEY());
    for (const clerkUserId of [ALICE, BOB]) await t.mutation(internal.users.markDeleted, { clerkUserId });
    vi.advanceTimersByTime(11 * MINUTE);
    expect(await sweepRemovedConnections(internalKey)).toEqual({ removed: 1, waiting: 1 });
    expect(idsOn("key-b")).toEqual([]);
    expect(await rowOf(bobs)).toBeNull();
  });
});

describe("replacing a key", () => {
  const replace = async (key = "key-c", userId = ALICE) =>
    replaceConnectionKey({ internalKey, userId, connectionId: alices, key: await sealed(key) });

  it("stops what the old key started, then uses the new one", async () => {
    start("key-a", alices, "same", ALICE, "paused");
    expect(await replace()).toBe("replaced");
    expect(idsOn("key-a")).toEqual([]);

    start("key-c", alices, "same");
    expect(await getOwnedSandbox(`e2b~${alices}:same`, ALICE)).not.toBeNull();
    expect(callsWith("key-c")).not.toEqual([]);
  });

  it("refuses while the old key can't stop them, or for another user", async () => {
    start("key-a", alices, "same");
    const before = await rowOf(alices);
    expect(await replace("key-c", BOB)).toBe("not_found");
    e2b.failures.set("key-a", DEAD_KEY());
    expect(await replace()).toBe("not_stopped");
    expect(await rowOf(alices)).toEqual(before);
  });

  it("doesn't take \"not found\" with the new key for a kill of what the old one started", async () => {
    await revoke(`e2b~${alices}:same`);
    expect(await replace()).toBe("replaced");
    // Started with the old key, and registered after the change.
    vi.advanceTimersByTime(4 * MINUTE);
    start("key-a", alices, "late");
    await revoke(`e2b~${alices}:late`);
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 2 });

    // Started with the new key.
    vi.advanceTimersByTime(10 * MINUTE);
    await revoke(`e2b~${alices}:new`);
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 2 });
    expect(await handles()).toHaveLength(2);

    vi.advanceTimersByTime(70 * MINUTE);
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 0 });
  });
});
