/// <reference types="vite/client" />
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";

import { convexTest, type TestConvex } from "convex-test";
import { type FunctionReference, getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// POST /api/sandbox on users' own accounts: the real Convex functions over a faked E2B, where a key
// opens the account it belongs to. Alice has two accounts, Bob one, and `key-ours` opens ours.

const e2b = vi.hoisted(() => {
  type Row = { metadata: Record<string, string>; state: string; endAt: Date; from?: string; files: string[] };
  type Opts = {
    apiKey: string; timeoutMs?: number; requestTimeoutMs?: number; metadata?: Record<string, string>; sandboxId?: string;
    query?: { metadata?: Record<string, string> }; limit?: number; logger?: { error(message: string, status: number): void };
  };
  class NotFound extends Error {}
  class Unauthorized extends Error {}
  class RateLimit extends Error {}
  class Timeout extends Error {}
  const accounts = new Map<string, Map<string, Row>>();
  const calls: { what: string; key: string; id: string; opts: Opts }[] = [];
  const state = {
    nextId: 0,
    /** Runs ahead of a request, as `what key`; what it throws is E2B's answer. */
    before: (() => {}) as (request: string) => unknown,
    /** Runs once the sandbox of a create exists. */
    created: (() => {}) as (id: string) => unknown,
    command: (() => {}) as (command: string) => unknown,
  };
  const request = async (what: string, opts: Opts, id = "") => {
    calls.push({ what, key: opts.apiKey, id, opts });
    try {
      await state.before(`${what} ${opts.apiKey}`);
    } catch (error) {
      // The SDK tells its logger the status of a failed response.
      const status = Number.parseInt((error as Error).message);
      if (status) opts.logger?.error("Response:", status);
      throw error;
    }
    return accounts.get(opts.apiKey)!;
  };
  const find = async (what: string, opts: Opts, id: string) => {
    const row = (await request(what, opts, id)).get(id);
    if (!row) throw new NotFound("not found");
    return row;
  };
  const handle = (sandboxId: string, opts: Opts) => ({
    sandboxId,
    getHost: (port: number) => `${port}-${sandboxId}.example`,
    getInfo: () => find("get", opts, sandboxId),
    kill: async (more?: Opts) => (await request("kill", { ...more, ...opts }, sandboxId)).delete(sandboxId),
    files: { write: async (files: { path: string }[]) => void accounts.get(opts.apiKey)!.get(sandboxId)!.files.push(...files.map(({ path }) => path)) },
    commands: {
      list: async () => [],
      run: async (command: string) => {
        await state.command(command);
        return { pid: 1, exitCode: 0, stderr: "", stdout: command === "node --version" ? "v22.12.0\n" : "open" };
      },
    },
  });
  const Sandbox = Object.assign(vi.fn(), {
    create: async (from: string, opts: Opts) => {
      const account = await request("create", opts);
      const id = `new${state.nextId++}`;
      account.set(id, { metadata: opts.metadata!, state: "running", endAt: new Date(Date.now() + opts.timeoutMs!), from, files: [] });
      await state.created(id);
      return handle(id, opts);
    },
    connect: async (id: string, opts: Opts) => {
      await find("connect", opts, id);
      return handle(id, opts);
    },
    getFullInfo: (id: string, opts: Opts) => find("get", opts, id),
    kill: async (id: string, opts: Opts) => (await request("kill", opts, id)).delete(id),
    list: (opts: Opts) => ({
      nextToken: undefined,
      nextItems: async () =>
        [...(await request("list", opts))]
          .filter(([, row]) => Object.entries(opts.query!.metadata!).every(([key, value]) => row.metadata[key] === value))
          .slice(0, opts.limit)
          .map(([sandboxId, row]) => ({ sandboxId, ...row })),
    }),
  });
  return { accounts, calls, state, Sandbox, NotFound, Unauthorized, RateLimit, Timeout };
});
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  resolveProjectEnv: vi.fn(),
  /** Runs ahead of a Convex function, by name, with its arguments. */
  beforeConvex: vi.fn(),
  convex: undefined as unknown as { query: (ref: unknown, args: unknown) => unknown; mutation: (ref: unknown, args: unknown) => unknown },
}));

vi.mock("e2b", () => ({
  Sandbox: e2b.Sandbox, SandboxNotFoundError: e2b.NotFound, AuthenticationError: e2b.Unauthorized,
  RateLimitError: e2b.RateLimit, TimeoutError: e2b.Timeout, CommandExitError: class extends Error {},
}));
vi.mock("@/lib/convex-client", () => {
  const call = (kind: "query" | "mutation") => async (ref: FunctionReference<"query" | "mutation">, args: unknown) => {
    const answer = await mocks.beforeConvex(getFunctionName(ref).split(":").pop(), args);
    return answer === undefined ? mocks.convex[kind](ref, args) : answer;
  };
  return { convex: { query: call("query"), mutation: call("mutation") } };
});
vi.mock("@/features/auth/server/require-user-id", () => ({ requireUserId: mocks.auth }));
vi.mock("@/features/integrations/server/env/resolve-env", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveProjectEnv: mocks.resolveProjectEnv,
}));

import { DELETE, PATCH } from "@/app/api/sandbox/[sandboxId]/route";
import { sealProviderKey } from "@/features/ai-providers/server/sealed-key";
import { clearDekCache, resetSecretSealer } from "@/features/integrations/server/crypto";
import { MAX_LIVE_SANDBOXES } from "@/features/sandbox-preview/server/project-sandbox";
import { CONNECTION_TAG, EXPIRY_TAG } from "@/features/sandbox-preview/server/provider/account";
import { fanoutHealth } from "@/features/sandbox-preview/server/provider/registry";
import { killRevokedRuntimes } from "@/features/sandbox-preview/server/runtime-fence";
import { forgetSandbox } from "@/features/sandbox-preview/server/sandbox-registry";
import { STREAM_BUDGET_MS } from "@/features/sandbox-preview/server/stream-budget";
import { classifySandboxError } from "@/features/sandbox-preview/utils/sandbox-error";
import { resetRateLimits } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import schema from "../../../../convex/schema";
import { POST, maxDuration } from "./route";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const MINUTE = 60_000;
const NOW = 1_800_000_000_000;
/** In every text of E2B's here, with the key. */
const E2B_TEXT = "E2B-SAYS";

type Connection = Id<"sandboxConnections">;
type Project = Id<"projects">;
let t: TestConvex<typeof schema>;
/** On the accounts of `key-a`, `key-c` and `key-b`. */
let alices: Connection;
let alicesOther: Connection;
let bobs: Connection;
let project: Project;
/** Everything that reached the browser. */
let sent: string[];
const logged = vi.fn();

const template = (key: string) => ({ name: `name-${key}`, templateId: `tpl-${key}`, buildId: "build1", recipeVersion: 1 });
const connect = async (userId: string, key: string) => {
  const id = await t.mutation(api.sandboxConnections.create, {
    internalKey, userId, provider: "e2b", label: "Mine", ...(await sealProviderKey(key, "sandboxConnections")),
  });
  await patch(id, { template: template(key) });
  return id;
};
type Row = NonNullable<Awaited<ReturnType<typeof rowOf>>>;
const patch = (id: Connection, fields: Partial<Row>) => t.run((ctx) => ctx.db.patch("sandboxConnections", id, fields));
const rowOf = (id: Connection) => t.run((ctx) => ctx.db.get("sandboxConnections", id));
const newProject = (sandboxChoice?: "platform" | Connection) =>
  t.run((ctx) => ctx.db.insert("projects", { name: "p", ownerId: ALICE, updatedAt: 0, sandboxChoice }));
const choose = (sandboxChoice?: "platform" | Connection) => t.run((ctx) => ctx.db.patch("projects", project, { sandboxChoice }));
const remove = (connectionId: Connection) => t.mutation(api.sandboxConnections.beginRemoval, { internalKey, userId: ALICE, connectionId });
const replaceKey = async (connectionId: Connection, key: string) =>
  t.mutation(api.sandboxConnections.update, {
    internalKey, userId: ALICE, connectionId,
    key: { ...(await sealProviderKey(key, "sandboxConnections")), replaces: (await rowOf(connectionId))!.secretRef },
  });
const handles = () => t.run(async (ctx) => (await ctx.db.query("runtimeHandles").collect()).map(({ sandboxId, state }) => `${sandboxId} ${state}`));

/** A sandbox already running on `key`'s account; `connection` is absent on ours. */
const running = (key: string, id: string, metadata: Record<string, string>, connection?: Connection) =>
  e2b.accounts.get(key)!.set(id, {
    metadata: { ...metadata, ...(connection && { [CONNECTION_TAG]: connection, [EXPIRY_TAG]: String(Date.now() + 60 * MINUTE) }) },
    state: "running", endAt: new Date(Date.now() + 60 * MINUTE), files: [],
  });
const idsOn = (key: string) => [...e2b.accounts.get(key)!.keys()];
const creates = () => e2b.calls.filter(({ what }) => what === "create");
const refusal = (status: number, key = "key-a") => new Error(`${status}: ${E2B_TEXT} ${key}`);

type Event = { type: string; message?: string; code?: string; reason?: string; sandboxId?: string; data?: string };
/** One boot, whose client leaves once the preview is ready. */
const boot = async (body: object = { projectId: project }, userId = ALICE) => {
  mocks.auth.mockResolvedValue({ userId, unauthorized: null });
  const client = new AbortController();
  const response = await POST(new Request("http://localhost/api/sandbox", {
    method: "POST", signal: client.signal, body: JSON.stringify({ files: [{ path: "index.html", content: "hi" }], ...body }),
  }));
  const events: Event[] = [];
  let buffer = "";
  const decoder = new TextDecoder();
  for (let reader = response.body!.getReader(), part = await reader.read(); !part.done; part = await reader.read()) {
    buffer += decoder.decode(part.value, { stream: true });
    if (buffer.includes('"type":"ready"')) client.abort();
  }
  sent.push(buffer);
  if (response.ok) for (const line of buffer.split("\n").filter(Boolean)) events.push(JSON.parse(line) as Event);
  const error = (response.ok ? events.find(({ type }) => type === "error") : JSON.parse(buffer)) as (Event & { error?: string }) | undefined;
  return {
    status: response.status,
    ready: events.find(({ type }) => type === "ready")?.sandboxId,
    resume: events.find(({ type }) => type === "resume")?.sandboxId,
    failure: error && { code: error.code, reason: error.reason, message: error.message ?? error.error },
  };
};
const failure = (reason: string) => ({ code: "account", reason, message: expect.any(String) });

beforeEach(async () => {
  // Only the clock: Convex, the sealer and the route still wait on real timers.
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("ok")));
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.stubEnv("CODENAYA_KEK_PROVIDER", "local");
  vi.stubEnv("CODENAYA_LOCAL_KEK", randomBytes(32).toString("base64"));
  vi.stubEnv("SANDBOX_USER_ACCOUNTS", "true");
  vi.stubEnv("E2B_API_KEY", "key-ours");
  vi.stubEnv("E2B_TEMPLATE", "our-template");
  for (const unset of ["E2B_ACCESS_TOKEN", "E2B_SANDBOX_URL", "E2B_DEBUG", "SANDBOX_PROVIDER", "SANDBOX_PROVIDER_FALLBACKS"]) vi.stubEnv(unset, "");
  resetSecretSealer();
  clearDekCache();
  resetRateLimits();
  sent = [];
  logged.mockReset();
  for (const method of ["error", "warn", "log"] as const) vi.spyOn(console, method).mockImplementation(logged);

  e2b.calls.length = 0;
  e2b.state.before = e2b.state.created = e2b.state.command = () => {};
  e2b.accounts.clear();
  for (const key of ["key-ours", "key-a", "key-b", "key-c"]) e2b.accounts.set(key, new Map());
  mocks.beforeConvex.mockReset();
  mocks.resolveProjectEnv.mockReset().mockResolvedValue({ publicEntries: [], secretEntries: [], failedKeys: [] });

  t = convexTest(schema, modules);
  mocks.convex = t as unknown as typeof mocks.convex;
  alices = await connect(ALICE, "key-a");
  alicesOther = await connect(ALICE, "key-c");
  bobs = await connect(BOB, "key-b");
  project = await newProject(alices);
});
afterEach(() => {
  // No key and none of E2B's text in what the browser got or in any log line, however it was printed.
  for (const seen of [sent, logged.mock.calls]) {
    expect(inspect(seen, { depth: null, showHidden: true, maxStringLength: null })).not.toMatch(new RegExp(`key-(a|b|c|ours)\\b|${E2B_TEXT}|${internalKey}`));
  }
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("where a preview starts", () => {
  const setDefault = (connectionId: Connection | null) =>
    t.withIdentity({ subject: ALICE }).mutation(api.sandboxConnections.setDefault, { connectionId });

  it.each([
    ["the project's setting before the default", "key-a", async () => { await setDefault(alicesOther); }],
    ["the default without a setting", "key-c", async () => { await choose(); await setDefault(alicesOther); }],
    ["ours when the project says so, whatever the default", "key-ours", async () => { await choose("platform"); await setDefault(alicesOther); }],
    ["ours with neither", "key-ours", async () => { await choose(); }],
  ])("is %s", async (_what, key, arrange) => {
    await arrange();
    const { ready } = await boot();
    expect(creates().map((call) => call.key)).toEqual([key]);
    const [id] = idsOn(key);
    const connection = { "key-a": alices, "key-c": alicesOther }[key];
    // On ours the id has no prefix, as before.
    expect(ready).toBe(connection ? `e2b~${connection}:${id}` : id);
    expect(e2b.accounts.get(key)!.get(id)!.from).toBe(connection ? `tpl-${key}:build1` : "our-template");
    expect((await rowOf(alices))!.lastUsedAt).toBe(key === "key-a" ? NOW : undefined);
  });

  it("is the caller's default without a project", async () => {
    await setDefault(alicesOther);
    await boot({});
    await boot({}, BOB);
    expect(creates().map(({ key }) => key)).toEqual(["key-c", "key-ours"]);
  });

  it("is never the request's to say", async () => {
    await choose();
    await boot({ projectId: project, sandboxChoice: alices, connectionId: alices, account: alices, userId: BOB });
    expect(creates().map(({ key }) => key)).toEqual(["key-ours"]);
  });

  it("is ours as before while users' accounts are off, without asking for a choice", async () => {
    vi.stubEnv("SANDBOX_USER_ACCOUNTS", "");
    running("key-a", "old", { userId: ALICE, projectId: project }, alices);
    const { ready } = await boot();
    expect(ready).toBe(idsOn("key-ours")[0]);
    const asked = mocks.beforeConvex.mock.calls.map(([name]) => name as string);
    expect(asked).toContain("getBootManifest");
    for (const name of ["resolve", "getSealed", "listSealed", "markUsed"]) expect(asked).not.toContain(name);
    expect(new Set(e2b.calls.map(({ key }) => key))).toEqual(new Set(["key-ours"]));
  });
});

describe("an account that can't be used", () => {
  const onConvex = (name: string, answer: () => unknown) =>
    mocks.beforeConvex.mockImplementation((called: string) => (called === name ? answer() : undefined));
  const convexIsDown = () => { throw new Error(`Server Error ${internalKey}`); };
  const building = { attemptId: "a", name: "n", recipeVersion: 1, step: "building" as const, expiresAt: NOW };

  it.each<[string, string, () => unknown]>([
    ["was removed", "account_removed", () => remove(alices)],
    ["is another user's", "account_removed", () => choose(bobs)],
    ["is gone by the time it is read", "account_removed", () => onConvex("getSealed", () => null)],
    ["can't be looked up", "internal", () => onConvex("resolve", convexIsDown)],
    ["can't be read", "internal", () => onConvex("getSealed", convexIsDown)],
    ["can't be told from the user's others", "internal", () => onConvex("listSealed", convexIsDown)],
    ["has a rejected key", "key_rejected", () => patch(alices, { status: "invalid" })],
    ["has a key we can't open", "cannot_open", () => patch(alices, { ciphertext: "AAAA" })],
    ["would get our token", "cannot_open", () => vi.stubEnv("E2B_ACCESS_TOKEN", "ours")],
    ["never got a template", "template_not_built", () => patch(alices, { template: undefined })],
    ["got a new key, and no build since", "template_not_built", () => patch(alices, { template: undefined, templateBuild: { ...building, state: "failed", errorCode: "key_changed" } })],
    ["is getting its template", "template_building", () => patch(alices, { template: undefined, templateBuild: { ...building, state: "building" } })],
    ["failed to build its template", "template_failed", () => patch(alices, { template: undefined, templateBuild: { ...building, state: "failed", errorCode: "timed_out" } })],
    ["lost its template", "template_missing", () => patch(alices, { template: undefined, templateBuild: { ...building, state: "failed", errorCode: "template_missing" } })],
    ["rejects its key", "key_rejected", () => { e2b.state.before = (request) => { if (request === "list key-a") throw refusal(401); }; }],
    ["is blocked", "account_refused", () => { e2b.state.before = (request) => { if (request === "list key-a") throw refusal(403); }; }],
    ["is at its limit", "rate_limited", () => { e2b.state.before = (request) => { if (request === "list key-a") throw refusal(429); }; }],
    ["doesn't answer", "provider_unreachable", () => { e2b.state.before = (request) => { if (request === "list key-a") throw refusal(503); }; }],
  ])("is an error when it %s: nothing starts anywhere, and the running preview goes on", async (_what, reason, arrange) => {
    running("key-ours", "old", { userId: ALICE, projectId: project });
    running("key-c", "old", { userId: ALICE, projectId: project }, alicesOther);
    await arrange();
    const { status, failure: told } = await boot();
    expect(status).toBe(503);
    expect(told).toEqual(failure(reason));
    expect(classifySandboxError({ code: told!.code, status })).toBe("account");
    expect(creates()).toEqual([]);
    expect(idsOn("key-ours")).toEqual(["old"]);
    expect(idsOn("key-c")).toEqual(["old"]);
  });

  it("is an error without a project too, when its list fails: that is not under the cap", async () => {
    await t.withIdentity({ subject: ALICE }).mutation(api.sandboxConnections.setDefault, { connectionId: alices });
    e2b.state.before = (request) => { if (request === "list key-a") throw refusal(503); };
    expect((await boot({})).failure).toEqual(failure("provider_unreachable"));
    expect(creates()).toEqual([]);
  });

  it("without our internal key is an error, not ours", async () => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "");
    expect((await boot({})).failure).toEqual(failure("cannot_open"));
    expect(creates()).toEqual([]);
  });
});

describe("a create that fails", () => {
  it.each<[string, () => Error]>([
    ["key_rejected", () => refusal(401)],
    // It may be the template that is refused, so the text doesn't call the account blocked.
    ["account_refused", () => refusal(403)],
    ["template_missing", () => refusal(404)],
    ["rate_limited", () => refusal(429)],
    ["provider_unreachable", () => refusal(500)],
    ["provider_unreachable", () => new e2b.Timeout(`${E2B_TEXT} key-a`)],
    ["internal", () => refusal(400)],
  ])("is tried once and told as %s, and cools nothing down", async (reason, answer) => {
    e2b.state.before = (request) => { if (request === "create key-a") throw answer(); };
    const { status, failure: told } = await boot();
    expect(status).toBe(200);
    expect(told).toEqual(failure(reason));
    expect(told!.message).not.toMatch(/is blocked/);
    expect(creates().map(({ key }) => key)).toEqual(["key-a"]);
    const { cooldown } = fanoutHealth();
    expect([cooldown.isCoolingDown("e2b"), cooldown.isCoolingDown(`e2b~${alices}`)]).toEqual([false, false]);

    const { status: keyStatus, errorCode, template: kept, templateBuild } = (await rowOf(alices))!;
    expect([keyStatus, errorCode]).toEqual(reason === "key_rejected" ? ["invalid", "key_rejected"] : ["active", undefined]);
    if (reason !== "template_missing") return expect(kept).toEqual(template("key-a"));
    expect(kept).toBeUndefined();
    expect(templateBuild).toMatchObject({ state: "failed", errorCode: "template_missing" });
    expect((await boot()).failure).toEqual(failure("template_missing"));
    expect(creates()).toHaveLength(1);
  });

  it("says nothing about a key or a template that replaced the one it used", async () => {
    const newer = { ...template("key-a"), buildId: "build2" };
    e2b.state.before = async (request) => { if (request === "create key-a") { await patch(alices, { template: newer }); throw refusal(404); } };
    await boot();
    expect((await rowOf(alices))!.template).toEqual(newer);

    e2b.state.before = async (request) => { if (request === "create key-a") { await patch(alices, { secretRef: "another" }); throw refusal(401); } };
    await boot();
    expect((await rowOf(alices))!.status).toBe("active");
  });
});

describe("the cap", () => {
  const fill = (key: string, metadata: Record<string, string>, connection?: Connection) => {
    for (let i = 0; i < MAX_LIVE_SANDBOXES; i++) running(key, `other${i}`, metadata, connection);
  };

  it("counts the previews on the chosen account only", async () => {
    fill("key-ours", { userId: ALICE });
    fill("key-c", { userId: ALICE }, alicesOther);
    expect((await boot()).ready).toBeDefined();

    fill("key-a", { userId: ALICE }, alices);
    const { status, failure: told } = await boot();
    expect([status, told?.code]).toEqual([429, "rate_limit"]);
    expect(creates()).toHaveLength(1);
  });

  it("neither counts nor lists the sandboxes that test a template", async () => {
    // As `testTemplate` tags them, whose own test says so.
    fill("key-a", { purpose: "template-test" }, alices);
    running("key-a", "mine", { userId: ALICE }, alices);
    expect((await boot()).ready).toBeDefined();
  });
});

describe("the project's earlier previews", () => {
  beforeEach(() => {
    running("key-ours", "old-ours", { userId: ALICE, projectId: project });
    running("key-a", "old-a", { userId: ALICE, projectId: project }, alices);
    running("key-c", "old-c", { userId: ALICE, projectId: project }, alicesOther);
    running("key-a", "untagged", { userId: ALICE, projectId: project });
    running("key-c", "elsewhere", { userId: ALICE, projectId: "another" }, alicesOther);
  });

  it.each(["key-ours", "key-a"])("are stopped on ours and on every connection when the new one starts on %s", async (key) => {
    if (key === "key-ours") await choose("platform");
    expect((await boot()).ready).toBeDefined();
    expect(idsOn("key-ours").filter((id) => id.startsWith("old"))).toEqual([]);
    expect(idsOn("key-a").filter((id) => !id.startsWith("new"))).toEqual(["untagged"]);
    expect(idsOn("key-c")).toEqual(["elsewhere"]);
  });

  it.each(["key-c", "key-ours"])("don't hold up a start on another account when %s is dead", async (dead) => {
    e2b.state.before = (request) => { if (request.endsWith(dead)) throw refusal(401, dead); };
    expect((await boot()).ready).toBeDefined();
    expect(creates().map(({ key }) => key)).toEqual(["key-a"]);
    expect(idsOn("key-a")).not.toContain("old-a");
    // Our own account stays in use for everyone else.
    expect(fanoutHealth().cooldown.isCoolingDown("e2b")).toBe(false);
  });
});

describe("how long a start and its sandbox take", () => {
  it("ends the sandbox within the hour that the cleanup's 70 minutes rest on, also after a resume", async () => {
    const { ready } = await boot();
    const [{ opts }] = creates();
    expect(opts.timeoutMs).toBe(60 * MINUTE);
    expect(opts.metadata![EXPIRY_TAG]).toBe(String(NOW + 60 * MINUTE));

    vi.advanceTimersByTime(58 * MINUTE);
    await boot({ projectId: project, resumeSandboxId: ready });
    const connects = e2b.calls.filter(({ what }) => what === "connect");
    expect(connects.map((call) => call.opts.timeoutMs)).toEqual([2 * MINUTE]);

    vi.advanceTimersByTime(3 * MINUTE);
    forgetSandbox(ready!);
    expect((await boot({ projectId: project, resumeSandboxId: ready })).failure?.message).toBe("Sandbox not found");
    expect(creates()).toHaveLength(1);
  });

  it("is over before the cleanup stops waiting for one, which is after 10 minutes", async () => {
    expect(maxDuration).toBeLessThan(10 * 60);
    await boot();
    expect(STREAM_BUDGET_MS + creates()[0].opts.requestTimeoutMs!).toBeLessThan(10 * MINUTE);

    // A server without a time limit of its own: too late to create anything.
    e2b.calls.length = 0;
    e2b.state.before = (request) => { if (request === "list key-a") vi.advanceTimersByTime(STREAM_BUDGET_MS); };
    expect((await boot()).failure).toEqual(failure("provider_unreachable"));
    expect(creates()).toEqual([]);
  });
});

describe("a connection that changes during a start", () => {
  const secrets = { publicEntries: [], secretEntries: [{ key: "TOKEN", value: "s3cret-value" }], failedKeys: [] };
  beforeEach(() => { mocks.resolveProjectEnv.mockResolvedValue(secrets); });
  /** The files of every sandbox that was made, at its kill. */
  const written: string[][] = [];
  beforeEach(() => {
    written.length = 0;
    e2b.state.before = (request) => { if (request.startsWith("kill")) written.push(...[...e2b.accounts.get(request.split(" ")[1])!.values()].map(({ files }) => files)); };
  });

  it("gets the project's secrets only once it was read again, on a registered runtime", async () => {
    const seen: unknown[] = [];
    mocks.beforeConvex.mockImplementation((name: string) => {
      if (["markUsed", "registerRuntime"].includes(name)) seen.push(name, idsOn("key-a").length, [...e2b.accounts.get("key-a")!.values()][0].files.length);
    });
    const { ready } = await boot();
    expect(seen).toEqual(["markUsed", 1, 0, "registerRuntime", 1, 0]);
    expect(await handles()).toEqual([`${ready} running`]);
    expect(ready).toMatch(new RegExp(`^e2b~${alices}:`));
  });

  it.each<[string, string, () => unknown]>([
    ["it is removed", "account_removed", () => { e2b.state.created = () => remove(alices); }],
    ["its key is replaced", "key_changed", () => { e2b.state.created = () => replaceKey(alices, "key-c"); }],
    ["it is removed right after it was read again", "account_removed", () => mocks.beforeConvex.mockImplementation(async (name: string) => { if (name === "markUsed") await remove(alices); })],
    ["it can't be read again", "internal", () => mocks.beforeConvex.mockImplementation((name: string) => { if (name === "getSealed" && creates().length) throw new Error(internalKey); })],
    // Out of time as well, which otherwise hands the sandbox on to the next request.
    ["it is removed as the time runs out", "account_removed", () => { e2b.state.created = async () => { await remove(alices); vi.advanceTimersByTime(STREAM_BUDGET_MS); }; }],
  ])("stops the new sandbox with the key that made it when %s, before anything went in", async (_what, reason, arrange) => {
    await arrange();
    const result = await boot();
    expect(result).toMatchObject({ ready: undefined, resume: undefined, failure: failure(reason) });
    expect(idsOn("key-a")).toEqual([]);
    expect(e2b.calls.filter(({ what }) => what === "kill").map(({ key }) => key)).toEqual(["key-a"]);
    expect(written).toEqual([[]]);
    expect(await handles()).toEqual([]);
    expect(creates().map(({ key }) => key)).toEqual(["key-a"]);
  });

  it("leaves a sandbox that it could not stop to the sweep", async () => {
    e2b.state.created = () => remove(alices);
    e2b.state.before = (request) => { if (request === "kill key-a") throw refusal(503); };
    expect((await boot()).failure).toEqual(failure("account_removed"));
    const [id] = idsOn("key-a");
    expect(await handles()).toEqual([`e2b~${alices}:${id} stale`]);

    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 1 });
    e2b.state.before = () => {};
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 0 });
    expect(idsOn("key-a")).toEqual([]);
  });
});

describe("after the create", () => {
  it("resumes, syncs and stops on the account in the id, whatever the project now says", async () => {
    e2b.state.created = () => { vi.advanceTimersByTime(STREAM_BUDGET_MS); };
    e2b.state.command = () => { throw new e2b.Timeout(E2B_TEXT); };
    const { resume } = await boot();
    const [native] = idsOn("key-a");
    expect(resume).toBe(`e2b~${alices}:${native}`);

    e2b.state.command = () => {};
    await choose("platform");
    mocks.beforeConvex.mockClear();
    e2b.calls.length = 0;
    // As another server instance would, which has no handle to it.
    forgetSandbox(resume!);
    expect((await boot({ projectId: project, resumeSandboxId: resume })).ready).toBe(resume);
    expect(mocks.beforeConvex.mock.calls.map(([name]) => name as string)).not.toContain("resolve");

    const at = { params: Promise.resolve({ sandboxId: resume! }) };
    const request = (method: string, body?: object) => new Request("http://localhost/api/sandbox/x", { method, body: body && JSON.stringify(body) });
    expect((await PATCH(request("PATCH", { files: [{ path: "a.js", content: "" }] }), at)).status).toBe(200);
    expect(e2b.accounts.get("key-a")!.get(native)!.files.at(-1)).toMatch(/a\.js$/);
    expect((await DELETE(request("DELETE"), at)).status).toBe(200);
    expect(idsOn("key-a")).toEqual([]);
    expect(new Set(e2b.calls.map(({ key }) => key))).toEqual(new Set(["key-a"]));
  });

  it("tells a failure of E2B's in our words, in a boot, a resume and a sync, and one of the app's as before", async () => {
    e2b.state.command = (command) => { if (command === "node --version") throw refusal(500); };
    expect((await boot()).failure).toEqual(failure("internal"));
    expect(idsOn("key-a")).toEqual([]);
    e2b.state.command = () => {};

    const { ready } = await boot();
    forgetSandbox(ready!);
    e2b.state.before = () => { throw refusal(401); };
    expect((await boot({ projectId: project, resumeSandboxId: ready })).failure).toEqual(failure("key_rejected"));
    const patched = await PATCH(
      new Request("http://localhost/api/sandbox/x", { method: "PATCH", body: JSON.stringify({ files: [{ path: "a.js", content: "" }] }) }),
      { params: Promise.resolve({ sandboxId: ready! }) },
    );
    expect(patched.status).toBe(500);
    sent.push(await patched.text());

    e2b.state.before = () => {};
    const nothing = await boot({ projectId: project, files: [{ path: "notes.md", content: "" }] });
    expect(nothing.failure).toMatchObject({ code: "transient", reason: undefined });
  });
});
