/// <reference types="vite/client" />
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";

import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real E2B SDK over a faked E2B, the real Convex functions, and the job run as Inngest
// runs it: a step's result is stored, and a step that throws or whose result is lost runs again.

const mocks = vi.hoisted(() => ({ convex: undefined as unknown, send: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({
  convex: new Proxy({}, { get: (_target, name: string) => Reflect.get(mocks.convex as object, name) }),
}));
vi.mock("@/inngest/client", () => ({
  inngest: { createFunction: (config: unknown, handler: unknown) => ({ config, handler }), send: mocks.send },
}));

import { sealProviderKey } from "@/features/ai-providers/server/sealed-key";
import { clearDekCache, resetSecretSealer } from "@/features/integrations/server/crypto";

import { api, internal } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import schema from "../../../../convex/schema";
import { buildSandboxTemplate } from "../inngest/build-sandbox-template";
import { openConnection, openReadyConnection, replaceConnectionKey, sweepRemovedConnections } from "./connected-accounts";
import { CONNECTION_TAG } from "./provider/account";
import { SandboxTemplateNotReadyError } from "./provider/types";
import { killRevokedRuntimes } from "./runtime-fence";
import { startTemplateBuild, type TemplateBuildJob } from "./template-build";
import { BROWSER_INSTALL_COMMAND, STARTER_WARMUP_COMMANDS, TEMPLATE_RECIPE_VERSION } from "./template-recipe";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const internalKey = "test-internal-key";
const ALICE = "user_alice";
const BOB = "user_bob";
const MINUTE = 60_000;
/** How long E2B takes to build. */
const BUILD_MS = 70_000;

type Connection = Id<"sandboxConnections">;
let t: TestConvex<typeof schema>;
/** On the accounts of `e2b_key_a` and `e2b_key_b`. */
let alices: Connection;
let bobs: Connection;

// ─── E2B ───

interface Build { id: string; startedAt?: number; result: "ready" | "error"; createdAt: string }
interface Account { templates: Map<string, { name: string; builds: Build[]; isPublic?: boolean }>; sandboxes: Map<string, { templateID: string; metadata: Record<string, string>; timeout: number }> }
let accounts: Map<string, Account>;
/** Every request, as `METHOD path`, and what it sent. */
let requests: { route: string; host: string; key: string | null; authorization: string | null; body: string }[];
/** Answers a request in E2B's place, or, returning nothing, lets it through. */
let intercept: (route: string, key: string) => Response | undefined | void;
/** Requests, by route, that E2B carries out while its answer gets lost. */
let lostAnswers: Set<string>;
let nodeVersion: string;
let nextId: number;

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
/** E2B's error text is its own; here it echoes the key. */
const refusal = (status: number, key: string | null) => answer(status, { code: status, message: `refused ${key}` });
const statusOf = ({ startedAt, result }: Build) =>
  startedAt === undefined ? "waiting" : Date.now() < startedAt + BUILD_MS ? "building" : result;

/** envd's reply to a command that prints `stdout`. */
const printed = (stdout: string) => {
  const messages = [{ event: { start: { pid: 7 } } }, { event: { data: { stdout: Buffer.from(stdout).toString("base64") } } }, { event: { end: { exitCode: 0, exited: true } } }, {}];
  return new Response(Buffer.concat(messages.map((message, index) => {
    const data = Buffer.from(JSON.stringify(message));
    const head = Buffer.alloc(5);
    head.writeUInt8(index === messages.length - 1 ? 2 : 0);
    head.writeUInt32BE(data.length, 1);
    return Buffer.concat([head, data]);
  })), { headers: { "Content-Type": "application/connect+json" } });
};

function serve(route: string, key: string | null, body: string): Response {
  if (route.includes("/process.Process/")) return printed(`${nodeVersion}\n`);
  const account = accounts.get(key ?? "");
  if (!account) return refusal(401, key);
  const [method, path] = route.split(" ");
  const parts = path.split("/").slice(1);
  const sandboxOf = (id: string) => ({
    sandboxID: id, ...account.sandboxes.get(id), envdVersion: "0.5.2", envdAccessToken: "envd", state: "running",
    startedAt: new Date().toISOString(), endAt: new Date(Date.now() + MINUTE).toISOString(),
  });
  // Another account's template is refused, one that doesn't exist is not found.
  const templateOf = (id: string, missing = 404) => account.templates.get(id) ??
    refusal([...accounts.values()].some(({ templates }) => templates.has(id)) ? 403 : missing, key);

  if (path.startsWith("/templates/aliases/")) {
    const found = [...account.templates].find(([, { name }]) => name === parts[2]);
    return found ? answer(200, { templateID: found[0], public: false }) : refusal(404, key);
  }
  if (route === "POST /v3/templates") {
    const { name } = JSON.parse(body);
    const build: Build = { id: `build${nextId++}`, result: "ready", createdAt: new Date(Date.now() + nextId).toISOString() };
    const existing = [...account.templates].find(([, template]) => template.name === name);
    const templateID = existing?.[0] ?? `template${nextId++}`;
    account.templates.set(templateID, { name, builds: [...(existing?.[1].builds ?? []), build] });
    return answer(202, { templateID, buildID: build.id, names: [name], aliases: [name], tags: [], public: false });
  }
  if (path.startsWith("/v2/templates/") && method === "POST") {
    const template = templateOf(parts[2]);
    if (template instanceof Response) return template;
    const build = template.builds.find(({ id }) => id === parts[4])!;
    // As E2B's server does: only a waiting build starts.
    if (build.startedAt !== undefined) return refusal(400, key);
    build.startedAt = Date.now();
    return new Response(null, { status: 202, headers: { "Content-Length": "0" } });
  }
  if (path.startsWith("/templates/")) {
    const template = templateOf(parts[1], parts[2] ? 400 : 404);
    if (template instanceof Response) return template;
    if (!parts[2]) return answer(200, { templateID: parts[1], public: template.isPublic ?? false, builds: template.builds.map((build) => ({ buildID: build.id, status: statusOf(build), createdAt: build.createdAt })) });
    const build = template.builds.find(({ id }) => id === parts[3]);
    if (!build) return refusal(400, key);
    const logs = [`npm says ${key}`];
    return answer(200, { templateID: parts[1], buildID: build.id, status: statusOf(build), logs, logEntries: [], reason: { message: logs[0] } });
  }
  if (route === "POST /sandboxes") {
    const { templateID, metadata, timeout } = JSON.parse(body);
    const [template, build] = templateID.split(":");
    const found = account.templates.get(template)?.builds.find(({ id }) => id === build);
    if (!found || statusOf(found) !== "ready") return refusal(404, key);
    const id = `sbx${nextId++}`;
    account.sandboxes.set(id, { templateID, metadata, timeout });
    return answer(201, sandboxOf(id));
  }
  if (path === "/v2/sandboxes") return answer(200, [...account.sandboxes.keys()].map(sandboxOf));
  if (parts[0] === "sandboxes" && parts[1]) {
    if (!account.sandboxes.has(parts[1])) return refusal(404, key);
    if (method === "DELETE") { account.sandboxes.delete(parts[1]); return new Response(null, { status: 204 }); }
    return answer(200, sandboxOf(parts[1]));
  }
  throw new Error(`unexpected request: ${route}`);
}

const routes = () => requests.map(({ route }) => route);
const made = (pattern: RegExp) => routes().filter((route) => pattern.test(route));
const CREATE = /^POST \/v3\/templates$/;
const START = /^POST \/v2\/templates\//;
const TEST = /^POST \/sandboxes$/;
const templatesOn = (key: string) => [...accounts.get(key)!.templates];

// ─── Inngest ───

const job = buildSandboxTemplate as unknown as {
  config: { concurrency: unknown; onFailure(context: unknown): Promise<void> };
  handler(context: unknown): Promise<unknown>;
};
/** All that Inngest stores: events, results and errors. */
let stored: unknown[];
type Step = { run(id: string, work: () => Promise<unknown>): Promise<unknown>; sleep(id: string, time: string): Promise<void> };

/** Runs functions that Convex scheduled and whose time has come. */
const runDue = async () => {
  const due = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect())
    .filter(({ state, scheduledTime }) => state.kind === "pending" && scheduledTime <= Date.now()));
  for (const { name, args } of due) {
    expect(name).toContain("expireTemplateBuild");
    await t.mutation(internal.sandboxConnections.expireTemplateBuild, args[0]);
  }
};

/** `before` runs ahead of every try of a step; `crashAfter`: that step's first result is lost. */
async function runJob({ data, before, crashAfter }: { data?: TemplateBuildJob; before?: (id: string) => unknown; crashAfter?: string } = {}) {
  const steps: string[] = [];
  const step: Step = {
    run: async (id, work) => {
      steps.push(id);
      for (let tries = 1; ; tries++) {
        await before?.(id);
        try {
          const result = await work();
          if (crashAfter === id && tries === 1) continue;
          stored.push(result);
          return result;
        } catch (error) {
          stored.push(error);
          if (tries === 4) throw error;
        }
      }
    },
    sleep: async (_id, time) => {
      if (steps.length > 100) throw new Error("the job doesn't end");
      vi.advanceTimersByTime(Number.parseInt(time) * 1000);
      await runDue();
    },
  };
  const event = { data: data ?? (mocks.send.mock.lastCall![0] as { data: TemplateBuildJob }).data };
  await job.handler({ event, step }).catch((error: unknown) => job.config.onFailure({ event: { data: { event } }, error, step }));
  return steps;
}

// ─── The user ───

const connect = async (userId: string, key: string) =>
  t.mutation(api.sandboxConnections.create, { internalKey, userId, provider: "e2b", label: "Mine", ...(await sealProviderKey(key, "sandboxConnections")) });
const rowOf = (id: Connection) => t.run((ctx) => ctx.db.get("sandboxConnections", id));
/** What the browser sees. */
const shown = async (id = alices, userId = ALICE) => {
  const { isReady, recipeVersion, build } = (await t.withIdentity({ subject: userId }).query(api.sandboxConnections.list, {})).find(({ _id }) => _id === id)!;
  return { isReady, recipeVersion, build };
};
const press = (connectionId: string = alices, userId = ALICE) => startTemplateBuild({ userId, connectionId });
const remove = () => t.mutation(api.sandboxConnections.beginRemoval, { internalKey, userId: ALICE, connectionId: alices });
const replaceKey = async (key: string) =>
  replaceConnectionKey({ internalKey, userId: ALICE, connectionId: alices, key: await sealProviderKey(key, "sandboxConnections") });
const READY = { isReady: true, recipeVersion: TEMPLATE_RECIPE_VERSION, build: undefined };
const failed = (errorCode: string) => ({ isReady: false, recipeVersion: undefined, build: expect.objectContaining({ state: "failed", errorCode }) });

const logged = vi.fn();
const KEYS = /e2b_key_|our-token|e2b_our/;

beforeEach(async () => {
  // Only the clock: Convex, the sealer and the SDK still wait on real timers.
  vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.stubEnv("CODENAYA_KEK_PROVIDER", "local");
  vi.stubEnv("CODENAYA_LOCAL_KEK", randomBytes(32).toString("base64"));
  vi.stubEnv("SANDBOX_USER_ACCOUNTS", "true");
  // Ours, none of which may reach a user's account.
  vi.stubEnv("E2B_API_KEY", "e2b_our_key");
  vi.stubEnv("E2B_TEMPLATE", "our-private-template");
  vi.stubEnv("E2B_TEMPLATE_MEMORY_MB", "8192");
  vi.stubEnv("E2B_API_URL", "https://api.ours.example");
  vi.stubEnv("E2B_DOMAIN", "ours.example");
  for (const unset of ["E2B_ACCESS_TOKEN", "E2B_SANDBOX_URL", "E2B_DEBUG"]) vi.stubEnv(unset, "");
  resetSecretSealer();
  clearDekCache();
  logged.mockReset();
  for (const method of ["error", "warn", "log", "info"] as const) vi.spyOn(console, method).mockImplementation(logged);

  accounts = new Map(["e2b_key_a", "e2b_key_b", "e2b_key_c"].map((key) => [key, { templates: new Map(), sandboxes: new Map() }]));
  // Two keys of one account.
  accounts.set("e2b_key_a2", accounts.get("e2b_key_a")!);
  requests = [];
  stored = [];
  lostAnswers = new Set();
  intercept = () => {};
  nodeVersion = "v22.21.0";
  nextId = 1;
  vi.stubGlobal("fetch", async (input: Request | URL | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const { host, pathname } = new URL(request.url);
    const [route, key] = [`${request.method} ${pathname}`, request.headers.get("X-API-KEY")];
    const body = await request.text();
    if (request.signal.aborted) throw request.signal.reason;
    requests.push({ route, host, key, authorization: request.headers.get("Authorization"), body });
    const response = intercept(route, key ?? "") ?? serve(route, key, body);
    if (lostAnswers.delete(route.replace(/(template|build|sbx)\d+/g, "$1"))) throw new TypeError("fetch failed", { cause: new Error(`${key}`) });
    return response;
  });
  mocks.send.mockReset().mockImplementation(async (event: unknown) => { stored.push(event); });

  t = convexTest(schema, modules);
  mocks.convex = t;
  alices = await connect(ALICE, "e2b_key_a");
  bobs = await connect(BOB, "e2b_key_b");
});

afterEach(async () => {
  // Whatever happened, no key is in an event, a step's output or error, a log or a row.
  const rows = await t.run((ctx) => ctx.db.query("sandboxConnections").collect());
  for (const kept of [stored, logged.mock.calls, rows]) expect(inspect(kept, { depth: null, showHidden: true })).not.toMatch(KEYS);
  // Nor E2B's own words.
  expect(inspect([stored, rows], { depth: null, showHidden: true })).not.toMatch(/refused|npm says/);
  for (const { host, key, authorization, body } of requests) {
    expect(host).toMatch(/^(api|49983-sbx\d+)\.e2b\.app$/);
    expect(authorization ?? "").not.toMatch(KEYS);
    if (host === "api.e2b.app") expect({ key, authorization }).toEqual({ key: expect.stringMatching(/^e2b_key_/), authorization: null });
    else expect(key).toBeNull();
    // Whole values: a template's random name can hold "our".
    expect(body).not.toMatch(/our-private-template|ours\.example|\b8192\b|e2b_/);
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("building the template in the user's account", () => {
  it("saves the name, then the ids, then starts the build, tests it in one sandbox and is ready", async () => {
    const seen: unknown[] = [];
    intercept = (route) => { if (CREATE.test(route) || START.test(route) || TEST.test(route)) seen.push(route.split("/")[1]); };
    expect(await press()).toBe("started");
    const { name } = (await rowOf(alices))!.templateBuild!;
    expect(name).toMatch(new RegExp(`^codenaya-node22-r${TEMPLATE_RECIPE_VERSION}-[a-z0-9]{16}$`));

    const progress = new Set<string>();
    await runJob({ before: async () => { progress.add(`${(await shown()).build?.step}`); } });
    expect([...progress]).toEqual(["creating", "building"]);
    expect(await shown()).toEqual(READY);
    expect(seen).toEqual(["v3", "v2", "sandboxes"]);

    const [[templateId, { name: created, builds }]] = templatesOn("e2b_key_a");
    expect(created).toBe(name);
    expect((await rowOf(alices))!.template).toEqual({ name, templateId, buildId: builds[0].id, recipeVersion: TEMPLATE_RECIPE_VERSION });
    expect((await rowOf(alices))!.templateBuild).toBeUndefined();

    // What E2B got is the recipe, and nothing else.
    const sent = (pattern: RegExp) => requests.filter(({ route }) => pattern.test(route)).map(({ body }) => JSON.parse(body));
    expect(sent(CREATE)).toEqual([{ name, cpuCount: 2, memoryMB: 2048 }]);
    expect(sent(START)).toEqual([{ fromImage: "node:22", force: false, steps: [
      { type: "RUN", args: [BROWSER_INSTALL_COMMAND, "root"], force: false },
      { type: "RUN", args: [STARTER_WARMUP_COMMANDS.join(" && "), "user"], force: false },
    ] }]);
    const [test, ...more] = sent(TEST);
    expect(more).toEqual([]);
    expect(test).toMatchObject({ templateID: `${templateId}:${builds[0].id}`, timeout: 300, metadata: { [CONNECTION_TAG]: alices, purpose: "template-test" } });
    // Previews are counted by it, and a test is not one.
    expect((test as { metadata: object }).metadata).not.toHaveProperty("userId");
    expect(accounts.get("e2b_key_a")!.sandboxes.size).toBe(0);
    expect(templatesOn("e2b_key_b")).toEqual([]);
  });

  it("holds an earlier recipe's template until the new one is ready, and starts that only when asked", async () => {
    const old = { name: "codenaya-node22-r0-x", templateId: "template_old", buildId: "build_old", recipeVersion: 0 };
    await t.run((ctx) => ctx.db.patch("sandboxConnections", alices, { template: old }));
    expect(await shown()).toEqual({ isReady: true, recipeVersion: 0, build: undefined });

    await press();
    nodeVersion = "v20.9.0";
    await runJob({ before: async () => { expect((await rowOf(alices))!.template).toEqual(old); } });
    expect(await shown()).toMatchObject({ isReady: true, recipeVersion: 0, build: { state: "failed", errorCode: "test_failed" } });

    // A build that failed its test is not tried again.
    nodeVersion = "v22.21.0";
    await press();
    await runJob();
    expect(await shown()).toEqual(READY);
    expect(made(START)).toHaveLength(2);
  });

  it("starts nothing when this recipe is in use or being built, for another user, or while accounts are off", async () => {
    expect(await press(alices, BOB)).toBe("not_found");
    expect(await press("nope")).toBe("not_found");
    vi.stubEnv("SANDBOX_USER_ACCOUNTS", "");
    expect(await press()).toBe("not_found");
    vi.stubEnv("SANDBOX_USER_ACCOUNTS", "true");
    expect(mocks.send).not.toHaveBeenCalled();

    await press();
    expect(await press()).toBe("building");
    await runJob();
    expect(await press()).toBe("ready");
    expect(mocks.send).toHaveBeenCalledOnce();
  });

  it("does nothing for an event with another user, connection or attempt", async () => {
    await press();
    const { data } = mocks.send.mock.lastCall![0] as { data: TemplateBuildJob };
    for (const forged of [{ userId: BOB }, { connectionId: bobs }, { attemptId: "other" }]) {
      expect(await runJob({ data: { ...data, ...forged } })).toEqual(["reserve-template"]);
    }
    expect(requests).toEqual([]);
    expect((await shown()).build?.state).toBe("building");
  });

  it("takes one of Inngest's slots per user, whatever number of connections they have", async () => {
    expect(job.config.concurrency).toEqual([{ key: "event.data.userId", limit: 1 }]);
    await press();
    await press(await connect(ALICE, "e2b_key_c"));
    expect(mocks.send.mock.calls.map(([{ data }]) => data.userId)).toEqual([ALICE, ALICE]);
  });

  it("can be asked for again when the job could not be sent", async () => {
    mocks.send.mockRejectedValueOnce(new Error("Inngest unavailable"));
    expect(await press()).toBe("not_started");
    expect(await shown()).toEqual(failed("not_started"));
    expect(await press()).toBe("started");
  });
});

describe("a crash never starts a second build", () => {
  const isBuiltOnce = async () => {
    expect(await shown()).toEqual(READY);
    const [[, { builds }], ...others] = templatesOn("e2b_key_a");
    expect(others).toEqual([]);
    expect(builds.filter(({ startedAt }) => startedAt !== undefined)).toHaveLength(1);
    expect(accounts.get("e2b_key_a")!.sandboxes.size).toBe(0);
  };

  it.each(["reserve-template", "create-template", "start-build", "check-build-1", "test-template"])("after %s", async (crashAfter) => {
    await press();
    expect(await runJob({ crashAfter })).toContain(crashAfter);
    await isBuiltOnce();
    expect(made(CREATE)).toHaveLength(1);
    expect(made(START)).toHaveLength(1);
  });

  it.each([
    "POST /v3/templates", "POST /v2/templates/template/builds/build", "GET /templates/template/builds/build/status", "POST /sandboxes",
  ])("when the answer to %s is lost", async (route) => {
    await press();
    lostAnswers.add(route);
    await runJob();
    expect(lostAnswers.size).toBe(0);
    // A sandbox whose create went unanswered ends by itself, or with the connection.
    accounts.get("e2b_key_a")!.sandboxes.clear();
    await isBuiltOnce();
    expect(made(CREATE)).toHaveLength(1);
  });

  it("between creating the template and saving its ids", async () => {
    await press();
    let isLost = true;
    mocks.convex = {
      query: t.query,
      mutation: async (ref: typeof api.sandboxConnections.updateTemplateBuild, args: Parameters<typeof t.mutation<typeof ref>>[1]) => {
        if (isLost && args!.change?.to === "created") { isLost = false; throw new Error("Convex unavailable"); }
        return t.mutation(ref, args);
      },
    };
    await runJob();
    expect(isLost).toBe(false);
    await isBuiltOnce();
    expect(made(CREATE)).toHaveLength(1);
  });

  it("when two runs of one attempt each create one", async () => {
    await press();
    const { data } = mocks.send.mock.lastCall![0] as { data: TemplateBuildJob };
    const { secretRef, templateBuild } = (await rowOf(alices))!;
    const created = (buildId: string) => t.mutation(api.sandboxConnections.updateTemplateBuild, {
      internalKey, ...data, secretRef, change: { to: "created", templateId: "template", buildId },
    });
    expect(await created("first")).toBe(true);
    expect(await created("second")).toBe(false);
    expect((await rowOf(alices))!.templateBuild).toEqual({ ...templateBuild, step: "building", templateId: "template", buildId: "first" });
  });

  it("and asking again takes over the build that is still running", async () => {
    await press();
    // E2B is down for longer than Inngest retries.
    intercept = (route, key) => (route.endsWith("/status") && made(START).length ? refusal(503, key) : undefined);
    await runJob();
    expect(await shown()).toEqual(failed("provider_unreachable"));

    intercept = () => {};
    // The saved build, also when the user started another one in the template meanwhile.
    const [, { builds }] = templatesOn("e2b_key_a")[0];
    builds.push({ id: "theirs", startedAt: 0, result: "ready", createdAt: "9" });
    expect(await press()).toBe("started");
    await runJob();
    expect((await rowOf(alices))?.template?.buildId).toBe(builds[0].id);
    builds.pop();
    await isBuiltOnce();
  });

  /** An attempt that failed while its build goes on, and the ids it saved. */
  const failedWhileBuilding = async () => {
    await press();
    intercept = (route, key) => (route.endsWith("/status") && made(START).length ? refusal(503, key) : undefined);
    await runJob();
    intercept = () => {};
    const { name, templateId, buildId } = (await rowOf(alices))!.templateBuild!;
    expect(buildId).toBe(templatesOn("e2b_key_a")[0][1].builds[0].id);
    return { name, templateId, buildId };
  };

  it.each([
    ["a proxy answers one request with a 403", () => {
      let isFirst = true;
      return (route: string) => {
        if (!route.endsWith("/status") || !isFirst) return;
        isFirst = false;
        return new Response("<html>Forbidden</html>", { status: 403 });
      };
    }],
    ["E2B refuses the whole account", () => (_route: string, key: string) => refusal(403, key)],
  ])("and asking again keeps the running build when %s", async (_what, refuse) => {
    const ids = await failedWhileBuilding();
    intercept = refuse();
    await press();
    await runJob();
    expect(await shown()).toEqual(failed("account_blocked"));
    expect((await rowOf(alices))!.templateBuild).toMatchObject(ids);

    intercept = () => {};
    await press();
    await runJob();
    await isBuiltOnce();
    expect((await rowOf(alices))!.template).toMatchObject(ids);
    expect(made(CREATE)).toHaveLength(1);
    expect(made(START)).toHaveLength(1);
  });

  const EMPTY: [string, () => Response][] = [
    ["an empty body", () => new Response(null, { status: 200, headers: { "Content-Length": "0" } })],
    ["{}", () => answer(200, {})],
    ["JSON null", () => answer(200, null)],
    ["a status we don't know", () => answer(200, { status: "paused" })],
  ];
  it.each(EMPTY)("and asking again keeps the running build when its status is a 200 with %s", async (_what, empty) => {
    const ids = await failedWhileBuilding();
    let isFirst = true;
    intercept = (route) => {
      if (!route.endsWith("/status") || !isFirst) return;
      isFirst = false;
      return empty();
    };
    await press();
    await runJob();
    await isBuiltOnce();
    expect((await rowOf(alices))!.template).toMatchObject(ids);
    expect(made(START)).toHaveLength(1);
  });

  it.each(EMPTY)("and a build is still started when its status was a 200 with %s", async (_what, empty) => {
    await press();
    let isFirst = true;
    intercept = (route) => {
      if (!route.endsWith("/status") || !isFirst) return;
      isFirst = false;
      return empty();
    };
    await runJob();
    expect(isFirst).toBe(false);
    await isBuiltOnce();
    expect(made(START)).toHaveLength(1);
  });

  it.each(EMPTY)("and a 200 with %s doesn't mean that its name is free", async (_what, empty) => {
    const ids = await failedWhileBuilding();
    intercept = (route, key) => {
      if (route.endsWith("/status")) return refusal(403, key);
      if (route.startsWith("GET /templates/aliases/")) return empty();
    };
    await press();
    await runJob();
    expect(await shown()).toEqual(failed("provider_unreachable"));
    expect((await rowOf(alices))!.templateBuild).toMatchObject(ids);
    expect(made(CREATE)).toHaveLength(1);
  });
});

describe("a template that isn't ours", () => {
  it("is never built into when it has our name", async () => {
    await press();
    const { name } = (await rowOf(alices))!.templateBuild!;
    const theirs = { name, builds: [{ id: "theirs", startedAt: 0, result: "ready" as const, createdAt: "" }] };
    accounts.get("e2b_key_a")!.templates.set("their_template", theirs);

    await runJob();
    expect(await shown()).toEqual(failed("name_taken"));
    expect(templatesOn("e2b_key_a")).toEqual([["their_template", { name, builds: [theirs.builds[0]] }]]);
    expect(routes().filter((route) => !route.startsWith("GET "))).toEqual([]);

    // The next attempt has a name of its own.
    await press();
    await runJob();
    expect(await shown()).toEqual(READY);
    expect(accounts.get("e2b_key_a")!.templates.get("their_template")!.builds).toHaveLength(1);
  });
});

describe("time limit", () => {
  it("ends an attempt after 20 minutes, and asking again takes its build over", async () => {
    await press();
    const startedAt = Date.now();
    let build: Build | undefined;
    // Still building after half an hour.
    const isSlow = () => { build ??= templatesOn("e2b_key_a")[0]?.[1].builds[0]; if (build) build.startedAt = Date.now(); };
    await runJob({ before: (id) => { if (id.startsWith("check")) isSlow(); } });
    expect(Date.now() - startedAt).toBe(20 * MINUTE);
    expect(await shown()).toEqual(failed("timed_out"));
    expect(made(TEST)).toEqual([]);

    await press();
    vi.advanceTimersByTime(BUILD_MS);
    await runJob();
    expect(await shown()).toEqual(READY);
    expect(made(CREATE)).toHaveLength(1);
    expect(made(START)).toHaveLength(1);
  });

  it("ends one whose job was lost, but not the attempt after it", async () => {
    await press();
    vi.advanceTimersByTime(19 * MINUTE);
    await runDue();
    expect((await shown()).build?.state).toBe("building");
    vi.advanceTimersByTime(MINUTE);
    await runDue();
    expect(await shown()).toEqual(failed("timed_out"));

    await press();
    await runDue();
    expect((await shown()).build?.state).toBe("building");
  });
});

describe("removing the connection during a build", () => {
  const STEPS = ["reserve-template", "create-template", "start-build", "check-build-1", "check-build-3", "test-template"];
  it.each(STEPS)("before %s saves nothing more and asks E2B nothing more", async (at) => {
    await press();
    let asked = -1;
    let row: Awaited<ReturnType<typeof rowOf>> = null;
    const steps = await runJob({ before: async (id) => {
      if (id !== at) return;
      await remove();
      asked = requests.length;
      row = await rowOf(alices);
    } });
    expect(steps.at(-1)).toBe(at);
    expect(requests).toHaveLength(asked);
    expect(await rowOf(alices)).toEqual(row);
  });

  it.each([[CREATE, "create-template"], [START, "start-build"], [TEST, "test-template"]])("while %s is under way saves nothing more", async (request, step) => {
    await press();
    let removal: Promise<unknown> | undefined;
    intercept = (route) => { if (request.test(route)) removal = remove(); };
    const steps = await runJob();
    await removal;
    const row = (await rowOf(alices))!;
    expect(steps.at(-1)).toBe(step === "start-build" ? "check-build-1" : step);
    expect(row).toMatchObject({ removingAt: expect.any(Number), templateBuild: { state: "building" } });
    expect(row.template).toBeUndefined();
    expect(accounts.get("e2b_key_a")!.sandboxes.size).toBe(0);
  });

  /** A connection removed 30 s into a build, 11 minutes ago: long enough for any other reason to keep the row. */
  const removedLongAgo = async () => {
    await press();
    await runJob({ before: async (id) => { if (id === "check-build-1") await remove(); } });
    vi.advanceTimersByTime(11 * MINUTE);
    return templatesOn("e2b_key_a")[0][1].builds[0];
  };
  const sweep = () => sweepRemovedConnections(internalKey);

  it("keeps the row until the build has ended", async () => {
    const build = await removedLongAgo();
    build.startedAt = Date.now();
    expect(await sweep()).toEqual({ removed: 0, waiting: 1 });
    vi.advanceTimersByTime(BUILD_MS);
    expect(await sweep()).toEqual({ removed: 1, waiting: 0 });
  });

  it.each([
    ["doesn't end", () => undefined],
    ["E2B says nothing about", (key: string) => refusal(503, key)],
  ])("keeps it only until the attempt's deadline for a build that %s", async (_what, status) => {
    const build = await removedLongAgo();
    intercept = (route, key) => { build.startedAt = Date.now(); return route.endsWith("/status") ? status(key) : undefined; };
    // 20 minutes after the attempt began, 30 s before the removal.
    vi.advanceTimersByTime(8 * MINUTE);
    expect(await sweep()).toEqual({ removed: 0, waiting: 1 });
    vi.advanceTimersByTime(MINUTE / 2);
    expect(await sweep()).toEqual({ removed: 1, waiting: 0 });
  });
});

describe("replacing the key during a build", () => {
  it.each(["create-template", "start-build", "check-build-1", "test-template"])("before %s saves nothing more", async (at) => {
    await press();
    let row: Awaited<ReturnType<typeof rowOf>> = null;
    const steps = await runJob({ before: async (id) => {
      if (id !== at) return;
      expect(await replaceKey("e2b_key_c")).toBe("replaced");
      row = await rowOf(alices);
    } });
    expect(steps.at(-1)).toBe(at);
    expect(await rowOf(alices)).toEqual(row);
    expect(await shown()).toEqual(failed("key_changed"));
    expect(requests.filter(({ key }) => key === "e2b_key_c")).toEqual([]);
  });

  it("refuses a write that a job with the old key makes after it", async () => {
    await press();
    const { data } = mocks.send.mock.lastCall![0] as { data: TemplateBuildJob };
    const write = (secretRef: string) => t.mutation(api.sandboxConnections.updateTemplateBuild, { internalKey, ...data, secretRef, change: { to: "testing" } });
    expect(await write("another")).toBe(false);
    expect(await write((await rowOf(alices))!.secretRef)).toBe(true);
  });

  it("builds again on another account, and leaves the first one's template alone", async () => {
    await press();
    await runJob();
    const before = structuredClone(templatesOn("e2b_key_a"));
    await replaceKey("e2b_key_c");
    // The new account doesn't have it.
    expect(await shown()).toEqual(failed("key_changed"));
    await press();
    await runJob();
    expect(await shown()).toEqual(READY);
    expect(templatesOn("e2b_key_a")).toEqual(before);
    expect(templatesOn("e2b_key_c")).toHaveLength(1);
    expect((await rowOf(alices))!.template!.templateId).toBe(templatesOn("e2b_key_c")[0][0]);
  });

  it("reuses the template when the new key opens the same account, after testing it again", async () => {
    await press();
    await runJob();
    const { template } = (await rowOf(alices))!;
    await replaceKey("e2b_key_a2");
    await press();
    await runJob();
    expect((await rowOf(alices))!.template).toEqual(template);
    expect(made(START)).toHaveLength(1);
    expect(made(TEST)).toHaveLength(2);
  });
});

describe("failures", () => {
  it("marks the connection invalid when E2B rejects its key, and active once a build with it works", async () => {
    await press();
    intercept = (route, key) => (CREATE.test(route) ? refusal(401, key) : undefined);
    await runJob();
    expect(await rowOf(alices)).toMatchObject({ status: "invalid", errorCode: "key_rejected" });

    // What says nothing about the key leaves that as it is.
    intercept = (route, key) => (CREATE.test(route) ? refusal(403, key) : undefined);
    await press();
    await runJob();
    expect(await rowOf(alices)).toMatchObject({ status: "invalid", errorCode: "key_rejected", templateBuild: { errorCode: "account_blocked" } });

    intercept = () => {};
    await press();
    await runJob();
    expect(await rowOf(alices)).toMatchObject({ status: "active", template: expect.anything() });
    expect((await rowOf(alices))!.errorCode).toBeUndefined();
    expect((await rowOf(bobs))!.status).toBe("active");
  });

  it.each([
    [401, "key_rejected", 1], [403, "account_blocked", 1], [429, "rate_limited", 4], [500, "provider_unreachable", 4], [418, "internal", 4],
  ])("stores %i as %s, after %i tries, and none of E2B's text", async (status, code, tries) => {
    await press();
    intercept = (route, key) => (CREATE.test(route) ? refusal(status, key) : undefined);
    await runJob();
    expect(await shown()).toEqual(failed(code));
    expect(made(CREATE)).toHaveLength(tries);
  });

  it.each([
    // A last try that failed is recorded by onFailure, one that repeating can't help by the step itself.
    ["onFailure", 500, "provider_unreachable"],
    ["a step", 401, "key_rejected"],
  ])("throws only a code when Convex refuses the failure that %s records", async (_who, status, code) => {
    await press();
    intercept = (route, key) => (CREATE.test(route) ? refusal(status, key) : undefined);
    mocks.convex = {
      query: t.query,
      mutation: async (ref: typeof api.sandboxConnections.updateTemplateBuild, args: Parameters<typeof t.mutation<typeof ref>>[1]) => {
        if (args!.change?.to !== "failed") return t.mutation(ref, args);
        const quoted = `ArgumentValidationError: ${JSON.stringify(args)}`;
        throw new Error(quoted, { cause: new Error(quoted) });
      },
    };
    await expect(runJob()).rejects.toMatchObject({ name: "TemplateBuildError", message: code });
    for (const kept of [stored, logged.mock.calls]) {
      expect(inspect(kept, { depth: null, showHidden: true })).not.toMatch(new RegExp(`${internalKey}|ArgumentValidationError|cause`));
    }
  });

  it("stores a failed build without its logs, and builds anew when asked", async () => {
    await press();
    await runJob({ before: (id) => { if (id === "check-build-1") templatesOn("e2b_key_a")[0][1].builds[0].result = "error"; } });
    expect(await shown()).toEqual(failed("build_failed"));
    await press();
    await runJob();
    expect(await shown()).toEqual(READY);
    expect(templatesOn("e2b_key_a")).toHaveLength(2);
  });

  it("says that the template is gone when the user deleted it", async () => {
    await press();
    await runJob({ before: (id) => { if (id === "check-build-1") accounts.get("e2b_key_a")!.templates.clear(); } });
    expect(await shown()).toEqual(failed("template_missing"));
  });

  it("refuses a template that the user made public, and builds a private one when asked", async () => {
    await press();
    await runJob({ before: (id) => { if (id === "test-template") templatesOn("e2b_key_a")[0][1].isPublic = true; } });
    expect(await shown()).toEqual(failed("template_public"));
    expect(made(TEST)).toEqual([]);
    await press();
    await runJob();
    expect(await shown()).toEqual(READY);
    expect(templatesOn("e2b_key_a")).toHaveLength(2);
  });

  it("doesn't take an answer that leaves out whether the template is public for a private one", async () => {
    await press();
    intercept = (route) => (made(START).length && /^GET \/templates\/template\d+$/.test(route) ? answer(200, { builds: [] }) : undefined);
    await runJob();
    expect(await shown()).toEqual(failed("provider_unreachable"));
    expect(made(TEST)).toEqual([]);
  });

  it("doesn't take a proxy's 404 for a missing template", async () => {
    await press();
    let isFirst = true;
    intercept = (route) => {
      if (!route.endsWith("/status") || !made(START).length || !isFirst) return;
      isFirst = false;
      return new Response("not found", { status: 404 });
    };
    await runJob();
    expect(isFirst).toBe(false);
    expect(await shown()).toEqual(READY);
  });

  it("gives up on a request that E2B leaves unanswered for 30 s", async () => {
    await press();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError")));
    await runJob();
    expect(new Set(timeout.mock.calls.flat())).toEqual(new Set([30_000]));
    expect(await shown()).toEqual(failed("provider_unreachable"));
  });

  it("refuses to send anything while our E2B_ACCESS_TOKEN is set, which the SDK would add", async () => {
    await press();
    vi.stubEnv("E2B_ACCESS_TOKEN", "our-token");
    await runJob();
    expect(await shown()).toEqual(failed("cannot_open"));
    expect(requests).toEqual([]);
  });

  it("ends when the saved key can't be opened", async () => {
    await press();
    await t.run((ctx) => ctx.db.patch("sandboxConnections", alices, { ciphertext: "AAAA" }));
    await runJob();
    expect(await shown()).toEqual(failed("cannot_open"));
    expect(requests).toEqual([]);
  });
});

describe("the test sandbox", () => {
  it("leaves the connection not ready while it can't be killed, and the sweep kills it", async () => {
    await press();
    intercept = (route, key) => (route.startsWith("DELETE /sandboxes/") ? refusal(503, key) : undefined);
    await runJob();
    expect(await shown()).toEqual(failed("provider_unreachable"));
    const running = [...accounts.get("e2b_key_a")!.sandboxes.keys()];
    expect(running).toHaveLength(4);
    const handles = () => t.run(async (ctx) => (await ctx.db.query("runtimeHandles").collect()).map(({ sandboxId, state }) => `${sandboxId} ${state}`));
    expect(await handles()).toEqual(running.map((id) => `e2b~${alices}:${id} stale`));

    intercept = () => {};
    expect(await killRevokedRuntimes(internalKey)).toMatchObject({ failed: 0 });
    expect(accounts.get("e2b_key_a")!.sandboxes.size).toBe(0);
    // Asking again tests the same build.
    await press();
    await runJob();
    expect(await shown()).toEqual(READY);
    expect(made(START)).toHaveLength(1);
  });

  it("is killed when Node doesn't run in it", async () => {
    await press();
    intercept = (route, key) => (route.includes("/process.Process/") ? refusal(503, key) : undefined);
    await runJob();
    expect(await shown()).toEqual(failed("provider_unreachable"));
    expect(accounts.get("e2b_key_a")!.sandboxes.size).toBe(0);
  });
});

describe("running a project", () => {
  const start = async (open: typeof openReadyConnection) => (await open((await rowOf(alices))!)).create({ timeoutMs: MINUTE, metadata: {} });

  it("is refused until the template is ready, and uses that build then, never E2B_TEMPLATE", async () => {
    const isRefused = async () => {
      await expect(start(openReadyConnection)).rejects.toBeInstanceOf(SandboxTemplateNotReadyError);
      // Nor by opening it as the cleanup does.
      await expect(start(openConnection)).rejects.toThrow("has no template yet");
    };
    await isRefused();
    await press();
    await runJob({ before: isRefused });

    const [[templateId, { builds }]] = templatesOn("e2b_key_a");
    await start(openReadyConnection);
    expect([...accounts.get("e2b_key_a")!.sandboxes.values()]).toMatchObject([{ templateID: `${templateId}:${builds[0].id}` }]);

    accounts.get("e2b_key_a")!.sandboxes.clear();
    await replaceKey("e2b_key_a2");
    await isRefused();
  });
});
