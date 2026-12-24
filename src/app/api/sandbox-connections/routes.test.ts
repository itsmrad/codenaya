/// <reference types="vite/client" />
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";

import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real E2B SDK over a faked E2B, and the real Convex functions.

const mocks = vi.hoisted(() => ({ convex: undefined as unknown, send: vi.fn(), auth: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({
  convex: new Proxy({}, { get: (_target, name: string) => Reflect.get(mocks.convex as object, name) }),
}));
vi.mock("@/inngest/client", () => ({ inngest: { createFunction: vi.fn(), send: mocks.send } }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));

import { openProviderKey } from "@/features/ai-providers/server/sealed-key";
import { clearDekCache, resetSecretSealer } from "@/features/integrations/server/crypto";
import { CONNECTION_TAG } from "@/features/sandbox-preview/server/provider/account";
import { TEMPLATE_RECIPE_VERSION } from "@/features/sandbox-preview/server/template-recipe";
import { resetRateLimits } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import schema from "../../../../convex/schema";
import { POST as buildRoute } from "./[id]/build/route";
import { PUT as keyRoute } from "./[id]/key/route";
import { DELETE as removeRoute } from "./[id]/route";
import { POST as testRoute } from "./[id]/test/route";
import { POST as connectRoute } from "./route";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const internalKey = "test-internal-key";
const [ALICE, BOB] = ["user_alice", "user_bob"];
const [KEY_A, KEY_B, KEY_C] = ["e2b_key_aaaa1111", "e2b_key_bbbb2222", "e2b_key_cccc3333"];
/** Anything that must not leave our server, E2B's own words included. */
const SECRETS = /e2b_key_|e2b_our|test-internal-key|E2B's own words|ArgumentValidationError/;

type Connection = Id<"sandboxConnections">;
let t: TestConvex<typeof schema>;
/** Sandboxes on the account of each key, by id, with the connection that started them. */
let accounts: Map<string, Map<string, string>>;
let requests: { route: string; key: string | null }[];
/** Answers a request in E2B's place, or, returning nothing, lets it through. */
let intercept: (route: string, key: string | null) => Response | undefined | void;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
/** E2B's error text is its own; here it echoes the key. */
const refusal = (status: number, key: string | null) => json(status, { code: status, message: `E2B's own words about ${key}` });

const serve = (route: string, key: string | null) => {
  const sandboxes = accounts.get(key ?? "");
  if (!sandboxes) return refusal(401, key);
  const row = (id: string) => ({
    sandboxID: id, templateID: "t", envdVersion: "0.5.2", state: "running", metadata: { [CONNECTION_TAG]: sandboxes.get(id) },
    startedAt: new Date().toISOString(), endAt: new Date(Date.now() + 60_000).toISOString(),
  });
  if (route === "GET /v2/sandboxes") return json(200, [...sandboxes.keys()].map(row));
  const [, method, id] = /^(GET|DELETE) \/sandboxes\/(\w+)$/.exec(route) ?? [];
  if (!id) throw new Error(`unexpected request: ${route}`);
  if (!sandboxes.has(id)) return refusal(404, key);
  if (method === "GET") return json(200, row(id));
  sandboxes.delete(id);
  return new Response(null, { status: 204 });
};

const logged = vi.fn();
const answers: string[] = [];
let lastHeaders: Headers;

/** One request, signed in as `userId`. */
const send = async (
  route: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>,
  { userId = ALICE, id = "", body, headers }: { userId?: string | null; id?: string; body?: unknown; headers?: Record<string, string> } = {},
) => {
  mocks.auth.mockResolvedValue({ userId });
  const request = new Request("http://localhost/api/sandbox-connections", {
    method: "POST",
    headers: { origin: "http://localhost", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const response = await route(request, { params: Promise.resolve({ id }) });
  const text = await response.text();
  answers.push(text, inspect([...response.headers]));
  lastHeaders = response.headers;
  // All but the shared 401, which says nothing about the user.
  if (userId) expect(lastHeaders.get("Cache-Control")).toBe("no-store");
  return { status: response.status, body: JSON.parse(text) as Record<string, unknown> };
};
const connect = (apiKey: string, userId = ALICE, more = {}) => send(connectRoute, { userId, body: { provider: "e2b", apiKey, ...more } });
const connected = async (apiKey: string, userId = ALICE) => (await connect(apiKey, userId)).body.connectionId as Connection;
const replace = (id: string, apiKey: string, userId = ALICE) => send(keyRoute, { id, userId, body: { apiKey } });

const rows = () => t.run((ctx) => ctx.db.query("sandboxConnections").collect());
const rowOf = (id: Connection) => t.run((ctx) => ctx.db.get("sandboxConnections", id));
const failure = (status: number, code: string) => ({ status, body: { ok: false, code, error: expect.any(String) } });

/** Every route, for `id`, with a body it accepts. */
const ROUTES = [
  ["connect", connectRoute, { provider: "e2b", apiKey: KEY_C }],
  ["test", testRoute, undefined],
  ["replace", keyRoute, { apiKey: KEY_C }],
  ["build", buildRoute, undefined],
  ["remove", removeRoute, undefined],
] as const;
const BY_ID = ROUTES.filter(([name]) => name !== "connect");
const WHEN_ON = ROUTES.filter(([name]) => name !== "remove");

/** How E2B can fail, and what we make of it. */
const E2B_FAILURES: [string, () => Response, number, string][] = [
  ["a blocked account", () => refusal(403, KEY_A), 400, "account_blocked"],
  ["a limit reached", () => refusal(429, KEY_A), 502, "rate_limited"],
  ["E2B being down", () => refusal(503, KEY_A), 502, "provider_unreachable"],
  ["no answer", () => { throw new TypeError("fetch failed", { cause: new Error(KEY_A) }); }, 502, "provider_unreachable"],
  ["a timeout", () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }, 502, "provider_unreachable"],
  ["an empty answer", () => new Response(null, { headers: { "Content-Length": "0" } }), 502, "provider_unreachable"],
  ["an answer of JSON null", () => json(200, null), 502, "provider_unreachable"],
  ["an answer we don't know", () => refusal(418, KEY_A), 500, "internal"],
];

beforeEach(async () => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.stubEnv("CODENAYA_KEK_PROVIDER", "local");
  vi.stubEnv("CODENAYA_LOCAL_KEK", randomBytes(32).toString("base64"));
  vi.stubEnv("SANDBOX_USER_ACCOUNTS", "true");
  vi.stubEnv("E2B_API_KEY", "e2b_our_key");
  for (const unset of ["E2B_ACCESS_TOKEN", "E2B_SANDBOX_URL", "E2B_DEBUG"]) vi.stubEnv(unset, "");
  resetSecretSealer();
  clearDekCache();
  resetRateLimits();
  logged.mockReset();
  for (const method of ["error", "warn", "log", "info"] as const) vi.spyOn(console, method).mockImplementation(logged);
  mocks.send.mockReset();

  accounts = new Map([KEY_A, KEY_B, KEY_C].map((key) => [key, new Map()]));
  requests = [];
  answers.length = 0;
  intercept = () => {};
  vi.stubGlobal("fetch", async (input: Request | URL | string, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const { host, pathname, searchParams } = new URL(request.url);
    expect(host).toBe("api.e2b.app");
    const [route, key] = [`${request.method} ${pathname}`, request.headers.get("X-API-KEY")];
    requests.push({ route, key });
    // As E2B does with a filter that has no pair in it.
    if (searchParams.get("metadata") === "") return refusal(400, key);
    return intercept(route, key) ?? serve(route, key);
  });
  t = convexTest(schema, modules);
  mocks.convex = t;
});

afterEach(async () => {
  // Whatever happened, no secret is in an answer, a log, an event or a row.
  for (const seen of [answers, logged.mock.calls, mocks.send.mock.calls, await rows()]) {
    expect(inspect(seen, { depth: null, showHidden: true })).not.toMatch(SECRETS);
  }
  // Nor did our own key go out.
  expect(requests.filter(({ key }) => !key?.startsWith("e2b_key_"))).toEqual([]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("every route", () => {
  it.each(ROUTES)("%s refuses a signed-out caller, and another site's page", async (_name, route, body) => {
    const id = await connected(KEY_A);
    const before = await rows();
    requests = [];
    expect(await send(route, { userId: null, id, body })).toEqual({ status: 401, body: { error: "Unauthorized" } });
    expect(await send(route, { id, body, headers: { origin: "https://evil.example" } })).toEqual(failure(403, "cross_origin"));
    expect(await rows()).toEqual(before);
    expect(requests).toEqual([]);
  });

  it.each(WHEN_ON)("%s does nothing while users' accounts are off", async (_name, route, body) => {
    const id = await connected(KEY_A);
    const before = await rows();
    requests = [];
    vi.stubEnv("SANDBOX_USER_ACCOUNTS", "");
    expect(await send(route, { id, body })).toEqual(failure(403, "not_enabled"));
    expect(await rows()).toEqual(before);
    expect(requests).toEqual([]);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it.each(BY_ID)("%s answers another user's connection like an unknown one", async (_name, route, body) => {
    const bobs = await connected(KEY_B, BOB);
    accounts.get(KEY_B)!.set("sbx1", bobs);
    const before = await rows();
    requests = [];
    // Also when the body names its owner.
    const answered = await Promise.all([bobs, "nope"].map((id) => send(route, { id, body: { ...body, userId: BOB } })));
    expect(answered).toEqual([failure(404, "not_found"), failure(404, "not_found")]);
    expect(answered[0]).toEqual(answered[1]);
    expect(await rows()).toEqual(before);
    expect(requests).toEqual([]);
  });

  it.each([
    ["connect", connectRoute, 5], ["test", testRoute, 10], ["replace", keyRoute, 5], ["build", buildRoute, 5], ["remove", removeRoute, 10],
  ] as const)("%s has a limit of its own, per user", async (_name, route, limit) => {
    for (let i = 0; i < limit; i++) expect((await send(route, { id: "nope" })).status).not.toBe(429);
    expect(await send(route, { id: "nope" })).toEqual(failure(429, "too_many_requests"));
    // In seconds: at most the longest window, an hour.
    expect(lastHeaders.get("Retry-After")).toMatch(/^[1-9]\d{0,3}$/);
    expect((await send(route, { id: "nope", userId: BOB })).status).not.toBe(429);
    for (const [, other] of ROUTES) {
      if (other !== route) expect((await send(other, { id: "nope" })).status).not.toBe(429);
    }
  });

  it.each(ROUTES)("%s says and logs nothing of an error of Convex's, which can quote our internal key", async (_name, route, body) => {
    const id = await connected(KEY_A);
    const quote = async (_ref: unknown, args: unknown) => {
      const quoted = `ArgumentValidationError: ${JSON.stringify(args)}`;
      throw new Error(quoted, { cause: new Error(quoted) });
    };
    mocks.convex = { query: quote, mutation: quote };
    expect(await send(route, { id, body })).toEqual(failure(500, "internal"));
    expect(logged).toHaveBeenCalled();
    mocks.convex = t;
  });

  it.each(ROUTES)("%s fails without our internal key, before asking E2B", async (_name, route, body) => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "");
    expect(await send(route, { id: "nope", body })).toEqual(failure(500, "internal"));
    expect(requests).toEqual([]);
  });
});

describe("connecting an account", () => {
  it("tests the key with one read, then saves it sealed and not ready", async () => {
    const { status, body } = await connect(` ${KEY_A}\n`, ALICE, { label: " Work ", userId: BOB });
    expect(requests).toEqual([{ route: "GET /v2/sandboxes", key: KEY_A }]);
    const [row, ...others] = await rows();
    expect(others).toEqual([]);
    expect({ status, body }).toEqual({ status: 200, body: { ok: true, connectionId: row._id } });
    expect(row).toMatchObject({ userId: ALICE, provider: "e2b", label: "Work", status: "active", isDefault: false, maskedPreview: "••••1111" });
    expect(row.template).toBeUndefined();
    expect(await openProviderKey(row, "sandboxConnections")).toBe(KEY_A);
    // No build without a press.
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("waits 15 seconds for E2B to test a key, new or saved", async () => {
    const limits = vi.spyOn(AbortSignal, "timeout");
    const id = await connected(KEY_A);
    expect(limits.mock.calls).toEqual([[15_000]]);
    await send(testRoute, { id });
    expect(limits.mock.calls).toEqual([[15_000], [15_000]]);
    await replace(id, KEY_C);
    expect(limits.mock.calls[2]).toEqual([15_000]);
  });

  it("gives each connection a secretRef of its own, also for the same key", async () => {
    await connect(KEY_A);
    await connect(KEY_A);
    const [one, two] = await rows();
    expect(one.secretRef).not.toBe(two.secretRef);
    expect(one.label).toBe("E2B");
  });

  it.each([["a key E2B rejects", () => refusal(401, KEY_A), 400, "key_rejected"] as const, ...E2B_FAILURES])(
    "saves nothing after %s", async (_what, reply, status, code) => {
      intercept = reply;
      expect(await connect(KEY_A)).toEqual(failure(status, code));
      expect(await rows()).toEqual([]);
    });

  it.each([
    ["no key", { apiKey: undefined }], ["an empty key", { apiKey: "" }], ["a blank key", { apiKey: " \n" }],
    ["a key no header can carry", { apiKey: `${KEY_A}\nX: 1` }], ["a key of 1001 characters", { apiKey: "k".repeat(1001) }],
    ["a name of 81 characters", { label: "n".repeat(81) }], ["another provider", { provider: "blaxel" }], ["no object", null], ["no JSON", `{"apiKey":"${KEY_A}`],
  ])("refuses %s without asking E2B", async (_what, body) => {
    const sent = body && typeof body === "object" ? { provider: "e2b", apiKey: KEY_A, ...body } : body;
    expect(await send(connectRoute, { body: sent })).toEqual(failure(400, "invalid_request"));
    expect(requests).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it("takes only JSON", async () => {
    const body = { provider: "e2b", apiKey: KEY_A };
    expect(await send(connectRoute, { body, headers: { "content-type": "text/plain" } })).toEqual(failure(415, "unsupported_media_type"));
    expect(requests).toEqual([]);
  });

  it("says when the user has as many as they can", async () => {
    for (let i = 0; i < 5; i++) await connect(KEY_A);
    resetRateLimits();
    expect(await connect(KEY_A)).toEqual(failure(409, "limit_exceeded"));
    expect(await rows()).toHaveLength(5);
  });

  it("says when too many removals are still under way", async () => {
    for (let i = 0; i < 10; i++) {
      const id = await connected(KEY_A);
      expect((await send(removeRoute, { id })).status).toBe(200);
      resetRateLimits();
    }
    const refused = await connect(KEY_A);
    expect(refused).toEqual(failure(409, "removals_pending"));
    // A dead key's row goes 70 minutes after its removal, at the next sweep.
    expect(refused.body.error).toContain("which can take over an hour");
    expect(await rows()).toHaveLength(10);
  });

  it("asks E2B nothing while our environment would leak into the request", async () => {
    vi.stubEnv("E2B_ACCESS_TOKEN", "e2b_our_token");
    expect(await connect(KEY_A)).toEqual(failure(500, "cannot_open"));
    expect(requests).toEqual([]);
  });
});

describe("testing a saved key", () => {
  it("marks a rejected key invalid, and a working one active again", async () => {
    const [alices, bobs] = [await connected(KEY_A), await connected(KEY_B, BOB)];
    intercept = (_route, key) => (key === KEY_A ? refusal(401, key) : undefined);
    expect(await send(testRoute, { id: alices })).toEqual(failure(400, "key_rejected"));
    expect(await rowOf(alices)).toMatchObject({ status: "invalid", errorCode: "key_rejected" });
    expect(await send(testRoute, { id: bobs, userId: BOB })).toEqual({ status: 200, body: { ok: true } });
    expect((await rowOf(bobs))!.status).toBe("active");

    intercept = () => {};
    requests = [];
    expect(await send(testRoute, { id: alices })).toEqual({ status: 200, body: { ok: true } });
    expect(requests).toEqual([{ route: "GET /v2/sandboxes", key: KEY_A }]);
    const row = await rowOf(alices);
    expect(row!.status).toBe("active");
    expect(row!.errorCode).toBeUndefined();
  });

  it.each(E2B_FAILURES)("records nothing about the key after %s", async (_what, reply, status, code) => {
    const id = await connected(KEY_A);
    const before = await rowOf(id);
    intercept = reply;
    expect(await send(testRoute, { id })).toEqual(failure(status, code));
    expect(await rowOf(id)).toEqual(before);
  });

  it("doesn't take an empty answer for a good key", async () => {
    const id = await connected(KEY_A);
    await t.run((ctx) => ctx.db.patch("sandboxConnections", id, { status: "invalid", errorCode: "key_rejected" }));
    intercept = () => json(200, null);
    expect(await send(testRoute, { id })).toEqual(failure(502, "provider_unreachable"));
    expect((await rowOf(id))!.status).toBe("invalid");
  });

  it("says that it's our fault when the saved key can't be opened", async () => {
    const id = await connected(KEY_A);
    await t.run((ctx) => ctx.db.patch("sandboxConnections", id, { ciphertext: "AAAA" }));
    expect(await send(testRoute, { id })).toEqual(failure(500, "cannot_open"));
    expect((await rowOf(id))!.status).toBe("active");
  });
});

describe("replacing the key", () => {
  it("tests the new one, stops what the old one started, and needs a new build", async () => {
    const id = await connected(KEY_A);
    const template = { name: "n", templateId: "t", buildId: "b", recipeVersion: TEMPLATE_RECIPE_VERSION };
    await t.run((ctx) => ctx.db.patch("sandboxConnections", id, { template }));
    accounts.get(KEY_A)!.set("sbx1", id).set("theirs", "");
    const before = (await rowOf(id))!;
    requests = [];

    expect(await replace(id, KEY_C)).toEqual({ status: 200, body: { ok: true } });
    expect(requests[0]).toEqual({ route: "GET /v2/sandboxes", key: KEY_C });
    expect([...accounts.get(KEY_A)!.keys()]).toEqual(["theirs"]);
    const row = (await rowOf(id))!;
    expect(row.secretRef).not.toBe(before.secretRef);
    expect(await openProviderKey(row, "sandboxConnections")).toBe(KEY_C);
    expect(row.template).toBeUndefined();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("keeps the old key while a sandbox it started can't be stopped", async () => {
    const id = await connected(KEY_A);
    accounts.get(KEY_A)!.set("sbx1", id);
    const before = await rowOf(id);
    intercept = (route, key) => (route.startsWith("DELETE ") ? refusal(500, key) : undefined);
    expect(await replace(id, KEY_C)).toEqual(failure(409, "not_stopped"));
    expect(await rowOf(id)).toEqual(before);
  });

  it("keeps the old key when E2B's answer doesn't say what still runs", async () => {
    const id = await connected(KEY_A);
    accounts.get(KEY_A)!.set("sbx1", id);
    const before = await rowOf(id);
    intercept = (_route, key) => (key === KEY_A ? json(200, null) : undefined);
    expect(await replace(id, KEY_C)).toEqual(failure(409, "not_stopped"));
    expect(await rowOf(id)).toEqual(before);
  });

  it.each([["a key E2B rejects", 401, 400, "key_rejected"], ["a blocked account", 403, 400, "account_blocked"]] as const)(
    "changes and stops nothing for %s", async (_what, reply, status, code) => {
      const id = await connected(KEY_A);
      accounts.get(KEY_A)!.set("sbx1", id);
      const before = await rowOf(id);
      intercept = (_route, key) => (key === KEY_C ? refusal(reply, key) : undefined);
      expect(await replace(id, KEY_C)).toEqual(failure(status, code));
      // It is the new key that was refused, not the saved one.
      expect(await rowOf(id)).toEqual(before);
      expect(accounts.get(KEY_A)!.size).toBe(1);
    });

  it.each([["an empty key", ""], ["a key of 1001 characters", "k".repeat(1001)]])("refuses %s without asking E2B", async (_what, key) => {
    const id = await connected(KEY_A);
    requests = [];
    expect(await replace(id, key)).toEqual(failure(400, "invalid_request"));
    expect(requests).toEqual([]);
  });

  it.each([
    ["another key was saved", 409, "conflict", (id: Connection) => t.run((ctx) => ctx.db.patch("sandboxConnections", id, { secretRef: "newer" }))],
    ["the connection was removed", 404, "not_found", (id: Connection) =>
      t.mutation(api.sandboxConnections.beginRemoval, { internalKey, userId: ALICE, connectionId: id })],
  ] as const)("saves nothing when %s meanwhile", async (_what, status, code, change) => {
    const id = await connected(KEY_A);
    const { ciphertext } = (await rowOf(id))!;
    mocks.convex = {
      query: t.query,
      mutation: async (ref: typeof api.sandboxConnections.update, args: Parameters<typeof t.mutation<typeof ref>>[1]) => {
        await change(id);
        return t.mutation(ref, args);
      },
    };
    expect(await replace(id, KEY_C)).toEqual(failure(status, code));
    expect((await rowOf(id))!.ciphertext).toBe(ciphertext);
  });
});

describe("pressing build", () => {
  const press = (id: string) => send(buildRoute, { id });

  it("starts one build, however often it is pressed", async () => {
    const id = await connected(KEY_A);
    expect(await press(id)).toEqual({ status: 200, body: { ok: true, state: "started" } });
    expect(await press(id)).toEqual({ status: 200, body: { ok: true, state: "building" } });
    expect(mocks.send).toHaveBeenCalledOnce();
    expect(mocks.send.mock.calls[0][0].data).toEqual({ userId: ALICE, connectionId: id, attemptId: expect.any(String) });
  });

  it("starts none when this recipe's template is in use", async () => {
    const id = await connected(KEY_A);
    const template = { name: "n", templateId: "t", buildId: "b", recipeVersion: TEMPLATE_RECIPE_VERSION };
    await t.run((ctx) => ctx.db.patch("sandboxConnections", id, { template }));
    expect(await press(id)).toEqual({ status: 200, body: { ok: true, state: "ready" } });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("says when the job could not be started, and can be pressed again", async () => {
    const id = await connected(KEY_A);
    mocks.send.mockRejectedValueOnce(new Error(`Inngest refused ${internalKey}`));
    expect(await press(id)).toEqual(failure(503, "not_started"));
    expect((await rowOf(id))!.templateBuild).toMatchObject({ state: "failed", errorCode: "not_started" });
    mocks.send.mockReset();
    expect(await press(id)).toMatchObject({ body: { state: "started" } });
  });
});

describe("removing a connection", () => {
  const remove = (id: string) => send(removeRoute, { id });

  it.each(["true", ""])("takes it out of use and stops its sandboxes, with SANDBOX_USER_ACCOUNTS=\"%s\"", async (flag) => {
    const [alices, bobs] = [await connected(KEY_A), await connected(KEY_B, BOB)];
    accounts.get(KEY_A)!.set("sbx1", alices).set("sbx2", alices).set("theirs", "");
    accounts.get(KEY_B)!.set("sbx1", bobs);
    vi.stubEnv("SANDBOX_USER_ACCOUNTS", flag);

    expect(await remove(alices)).toEqual({ status: 200, body: { ok: true, notStopped: 0 } });
    expect([...accounts.get(KEY_A)!.keys()]).toEqual(["theirs"]);
    expect(accounts.get(KEY_B)!.size).toBe(1);
    // The sweep deletes it, once no start can still be under way.
    expect((await rowOf(alices))!.removingAt).toEqual(expect.any(Number));
    expect((await rowOf(bobs))!.removingAt).toBeUndefined();
    expect(await t.withIdentity({ subject: ALICE }).query(api.sandboxConnections.list, {})).toEqual([]);
  });

  it("says how many could not be stopped, and tries again when asked again", async () => {
    const id = await connected(KEY_A);
    for (let i = 1; i <= 7; i++) accounts.get(KEY_A)!.set(`sbx${i}`, id);
    intercept = (route, key) => (/^DELETE .*sbx[267]$/.test(route) ? refusal(500, key) : undefined);
    expect(await remove(id)).toEqual({ status: 200, body: { ok: true, notStopped: 3 } });
    expect(accounts.get(KEY_A)!.size).toBe(3);

    intercept = () => {};
    expect(await remove(id)).toEqual({ status: 200, body: { ok: true, notStopped: 0 } });
    expect(accounts.get(KEY_A)!.size).toBe(0);
  });

  it("counts those it had no time left for", async () => {
    const id = await connected(KEY_A);
    for (let i = 1; i <= 7; i++) accounts.get(KEY_A)!.set(`sbx${i}`, id);
    vi.useFakeTimers({ toFake: ["Date"] });
    // The minute runs out on the first five.
    intercept = (route) => { if (route === "DELETE /sandboxes/sbx5") vi.advanceTimersByTime(61_000); };
    try {
      expect(await remove(id)).toEqual({ status: 200, body: { ok: true, notStopped: 7 } });
    } finally {
      vi.useRealTimers();
    }
    expect(requests.filter(({ route }) => /sbx[67]/.test(route))).toEqual([]);
  });

  it.each([["a dead key", () => refusal(401, KEY_A)], ["no answer", () => { throw new TypeError("fetch failed"); }], ["an empty answer", () => json(200, null)]])(
    "doesn't claim that nothing runs after %s", async (_what, reply) => {
      const id = await connected(KEY_A);
      intercept = reply;
      expect(await remove(id)).toEqual({ status: 200, body: { ok: true, notStopped: null } });
      expect((await rowOf(id))!.removingAt).toEqual(expect.any(Number));
    });

  it("ends every other use of it", async () => {
    const id = await connected(KEY_A);
    await remove(id);
    expect(await send(testRoute, { id })).toEqual(failure(404, "not_found"));
    expect(await replace(id, KEY_C)).toEqual(failure(404, "not_found"));
    expect(await send(buildRoute, { id })).toEqual(failure(404, "not_found"));
  });
});
