import { inspect } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createE2bProvider, openUserE2bProvider, testE2bKey } from "./e2b";
import {
  type ConnectedProvider, type Sandbox, SandboxAccountBlockedError, SandboxConfigError, SandboxImageNotFoundError, SandboxKeyRejectedError,
  SandboxNotFoundError, SandboxRateLimitError, SandboxTimeoutError, SandboxUnreachableError,
} from "./types";

// The real SDK over a faked network: what a user's key is sent with, where to, and what
// becomes of a failed response is the SDK's doing, so a mocked SDK could not show it.

const KEY = "e2b_users_own_key";
const fetchMock = vi.fn<(request: Request | URL | string, init?: RequestInit) => Promise<Response>>();
const asRequest = (input: Request | URL | string, init?: RequestInit) => (input instanceof Request ? input : new Request(input, init));

/** Every request made, whichever way the SDK passed it to fetch. */
const requests = () => fetchMock.mock.calls.map(([input, init]) => asRequest(input, init));

const running = {
  sandboxID: "sbx1", templateID: "t", envdVersion: "0.5.2", envdAccessToken: "envd", state: "running",
  metadata: { a: "1", codenayaConnection: "conn1", codenayaExpiresAt: String(Date.now() + 3_600_000) },
  startedAt: new Date().toISOString(), endAt: new Date(Date.now() + 60_000).toISOString(),
};
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status });
/** A failure the SDK's client drops: no body, and a Content-Length that says so. */
const empty = (status: number) => () => new Response(null, { status, headers: { "Content-Length": "0" } });

type Reply = () => Response | Promise<Response>;
/** E2B with one sandbox, tagged as ours, that a kill ends. `replies` go over that, by method and path. */
const serve = (replies: Record<string, Reply> = {}) => {
  let isKilled = false;
  const routes: Record<string, Reply> = {
    "GET /sandboxes/sbx1": () => (isKilled ? json(404, { code: 404, message: "not found" }) : json(200, running))(),
    "DELETE /sandboxes/sbx1": () => { isKilled = true; return new Response(null, { status: 204 }); },
    "POST /sandboxes": json(201, running),
    "POST /sandboxes/sbx1/connect": json(200, running),
    "POST /sandboxes/sbx1/snapshots": json(201, { snapshotID: "snap:1" }),
    "GET /v2/sandboxes": json(200, [running]),
    "GET /snapshots": json(200, [{ snapshotID: "snap:1" }]),
    "DELETE /templates/snap%3A1": () => new Response(null, { status: 204 }),
    "GET /files": () => new Response("text"),
    "POST /files": json(200, [{ path: "/a" }]),
    ...replies,
  };
  fetchMock.mockImplementation(async (input, init) => {
    const { method, url } = asRequest(input, init);
    const route = `${method} ${new URL(url).pathname}`;
    if (!routes[route]) throw new Error(`unexpected request: ${route}`);
    return routes[route]();
  });
};

const create = { timeoutMs: 60_000, metadata: {} };
/** With a build id, which must arrive as it is. */
const template = "theirtemplate:0b1c2d3e";
const open = (apiKey = KEY) => openUserE2bProvider("conn1", { apiKey, template });

const thrown = async (request: () => Promise<unknown>) => {
  try {
    await request();
  } catch (error) {
    return error as Error;
  }
  throw new Error("did not throw");
};

/** Every call that reaches E2B's API, with the request it fails on. */
const API_CALLS: [string, string, (provider: ConnectedProvider, sandbox: Sandbox) => Promise<unknown>][] = [
  ["create", "POST /sandboxes", (provider) => provider.create(create)],
  ["createFromSnapshot", "POST /sandboxes", (provider) => provider.createFromSnapshot!("snap:1", create)],
  ["connect's tag read", "GET /sandboxes/sbx1", (provider) => provider.connect("sbx1")],
  ["connect", "POST /sandboxes/sbx1/connect", (provider) => provider.connect("sbx1")],
  ["inspect", "GET /sandboxes/sbx1", (provider) => provider.inspect!("sbx1")],
  ["list", "GET /v2/sandboxes", (provider) => provider.list({})],
  ["listStarted", "GET /v2/sandboxes", (provider) => provider.listStarted()],
  ["kill's tag read", "GET /sandboxes/sbx1", (provider) => provider.kill("sbx1")],
  ["kill", "DELETE /sandboxes/sbx1", (provider) => provider.kill("sbx1")],
  ["info", "GET /sandboxes/sbx1", (_provider, sandbox) => sandbox.info()],
  ["the handle's kill", "DELETE /sandboxes/sbx1", (_provider, sandbox) => sandbox.kill()],
  ["snapshot", "POST /sandboxes/sbx1/snapshots", (provider, sandbox) => provider.snapshot!(sandbox)],
  ["deleteSnapshot's lookup", "GET /snapshots", (provider) => provider.deleteSnapshot!("snap:1")],
  ["deleteSnapshot", "DELETE /templates/snap%3A1", (provider) => provider.deleteSnapshot!("snap:1")],
];
/** Every call that reaches the sandbox itself. */
const COMMANDS: [string, string, (sandbox: Sandbox) => Promise<unknown>][] = [
  ["run", "POST /process.Process/Start", (sandbox) => sandbox.run("true")],
  ["start", "POST /process.Process/Start", (sandbox) => sandbox.start("true")],
  ["listCommands", "POST /process.Process/List", (sandbox) => sandbox.listCommands!()],
  ["killCommand", "POST /process.Process/SendSignal", (sandbox) => sandbox.killCommand!(1)],
];
const FILES: typeof COMMANDS = [
  ["readFile", "GET /files", (sandbox) => sandbox.readFile("/a", "text")],
  ["readFile as bytes", "GET /files", (sandbox) => sandbox.readFile("/a", "bytes")],
  ["writeFiles", "POST /files", (sandbox) => sandbox.writeFiles([{ path: "/a", data: "text" }])],
];

/** What `call` throws when E2B answers `route` with `reply`, on a sandbox opened before that. */
const failureOf = async (route: string, reply: Reply, call: (provider: ConnectedProvider, sandbox: Sandbox) => Promise<unknown>) => {
  serve();
  const provider = open();
  const sandbox = await provider.connect("sbx1");
  serve({ [route]: reply });
  return thrown(() => call(provider, sandbox));
};

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("E2B_API_KEY", "e2b_our_key");
  vi.stubEnv("E2B_DOMAIN", "ours.example");
  vi.stubEnv("E2B_API_URL", "https://api.ours.example");
  vi.stubEnv("E2B_TEMPLATE", "our-private-template");
  for (const unset of ["E2B_ACCESS_TOKEN", "E2B_SANDBOX_URL", "E2B_DEBUG"]) vi.stubEnv(unset, "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("a user's key in the real E2B SDK", () => {
  it("goes only to E2B's public API, alone, whatever our environment says", async () => {
    serve();
    const provider = open(` ${KEY}\n`);
    const created = await provider.create(create);
    await created.info();
    await provider.snapshot!(created);
    await (await provider.connect("sbx1")).info();
    await (await provider.inspect!("sbx1")).info();
    expect(await provider.list({})).toHaveLength(1);
    expect(await provider.deleteSnapshot!("snap:1")).toBe(true);
    await provider.createFromSnapshot!("snap:1", create);
    expect(await provider.kill("sbx1")).toBe(true);
    await created.kill();

    expect(requests().map(({ method, url }) => `${method} ${url.replace(/\?.*/, "")}`)).toEqual([
      "POST https://api.e2b.app/sandboxes",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "POST https://api.e2b.app/sandboxes/sbx1/snapshots",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "POST https://api.e2b.app/sandboxes/sbx1/connect",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "GET https://api.e2b.app/v2/sandboxes",
      "GET https://api.e2b.app/snapshots",
      "DELETE https://api.e2b.app/templates/snap%3A1",
      "POST https://api.e2b.app/sandboxes",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "DELETE https://api.e2b.app/sandboxes/sbx1",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "DELETE https://api.e2b.app/sandboxes/sbx1",
      "GET https://api.e2b.app/sandboxes/sbx1",
    ]);
    expect(await requests()[0].json()).toMatchObject({ templateID: template });
    for (const { headers } of requests()) {
      expect(headers.get("X-API-KEY")).toBe(KEY);
      expect(headers.get("Authorization")).toBeNull();
    }
  });

  it("asks for a machine whose ports are open and whose control port is not", async () => {
    serve();
    await open().create({ ...create, publicPorts: true, pauseOnTimeout: true });
    await open().create(create);
    const [machine, preview] = await Promise.all(requests().map((request) => request.json()));
    expect(machine).toMatchObject({ secure: true, network: { allowPublicTraffic: true }, autoPause: true });
    expect(machine.autoResume?.enabled ?? false).toBe(false);
    expect(preview.network).toBeUndefined();
    expect(preview.autoPause ?? false).toBe(false);
  });

  it("never reaches the sandbox itself, which is on E2B's public domain", async () => {
    serve();
    const sandbox = await open().connect("sbx1");
    fetchMock.mockClear();

    expect(await sandbox.readFile("/a", "text")).toBe("text");

    const [request] = requests();
    expect(new URL(request.url).host).toBe("49983-sbx1.e2b.app");
    expect(inspect([...request.headers])).not.toContain(KEY);
    expect(await sandbox.previewUrl(4000)).toBe("https://4000-sbx1.e2b.app");
  });

  it.each(["", "   ", "\n", "e2b_a\nb", "e2b_é"])("is refused as %j before any request, never replaced with ours", (key) => {
    expect(() => open(key)).toThrow(SandboxConfigError);
    expect(() => open(key)).toThrow(/^The connected E2B account's key is empty or malformed$/);
  });

  describe.each([["E2B_ACCESS_TOKEN", "our-token"], ["E2B_SANDBOX_URL", "https://ours.example"], ["E2B_DEBUG", "True"]])(
    "while %s is set, which no option can turn off", (name, value) => {
      it("opens nothing", () => {
        vi.stubEnv(name, value);
        expect(() => open()).toThrow(SandboxConfigError);
        expect(() => open()).toThrow(name);
      });

      it("sends nothing from an account or a sandbox opened before that", async () => {
        serve();
        const provider = open();
        const sandbox = await provider.connect("sbx1");
        fetchMock.mockClear();
        vi.stubEnv(name, value);

        for (const [, , call] of API_CALLS) expect((await thrown(() => call(provider, sandbox))).constructor).toBe(SandboxConfigError);
        for (const [, , call] of [...COMMANDS, ...FILES]) expect((await thrown(() => call(sandbox))).constructor).toBe(SandboxConfigError);
        expect(fetchMock).not.toHaveBeenCalled();
      });
    },
  );
});

describe("a user's account's failures, as the real E2B SDK reports them", () => {
  describe.each(API_CALLS)("%s", (_name, route, call) => {
    it.each([
      [401, SandboxKeyRejectedError],
      [403, SandboxAccountBlockedError],
      [429, SandboxRateLimitError],
      [500, SandboxUnreachableError],
      [502, SandboxUnreachableError],
      [503, SandboxUnreachableError],
      [504, SandboxUnreachableError],
    ])("types a %i, with or without a body, and never repeats the key it echoes", async (status, Expected) => {
      const told = await failureOf(route, json(status, { code: status, message: `no: ${KEY}` }), call);
      expect(told.constructor).toBe(Expected);
      expect(told.message).toContain("no: [key]");
      expect(inspect(told, { depth: null, showHidden: true })).not.toContain(KEY);

      const silent = await failureOf(route, empty(status), call);
      expect(silent.constructor).toBe(Expected);
      expect(silent.message).toBe(`${status}: E2B gave no reason`);
    });

    it("types a response cut off midway", async () => {
      const cut = () => new Response(new ReadableStream({ start: (body) => body.error(new TypeError("terminated")) }));
      expect((await failureOf(route, cut, call)).constructor).toBe(SandboxUnreachableError);
    });

    it.each([
      ["timed out", () => AbortSignal.timeout(0), SandboxTimeoutError],
      ["never connected", null, SandboxUnreachableError],
    ])("types a request that %s", async (_what, signal, Expected) => {
      const error = await failureOf(route, async () => {
        // What fetch itself rejects with, and a cause that has the key in it.
        if (!signal) throw new TypeError("fetch failed", { cause: new Error(`connect ${KEY}`) });
        const aborted = signal();
        await new Promise((resolve) => aborted.addEventListener("abort", resolve));
        throw aborted.reason;
      }, call);
      expect(error.constructor).toBe(Expected);
      expect(inspect(error, { depth: null, showHidden: true })).not.toContain(KEY);
    });
  });

  it.each([
    ["a code", json(404, { code: 404, message: "not found" }), SandboxNotFoundError],
    ["text", json(404, "not found"), SandboxUnreachableError],
    ["nothing", empty(404), SandboxUnreachableError],
  ])(
    "believes that a sandbox is missing, unlike an image, only from a 404 with E2B's code (%s)", async (_body, reply, Expected) => {
      const typeOf = async (name: string) => {
        const [, route, call] = API_CALLS.find(([each]) => each === name)!;
        return (await failureOf(route, reply, call)).constructor;
      };
      for (const name of ["create", "createFromSnapshot"]) expect(await typeOf(name)).toBe(SandboxImageNotFoundError);
      for (const name of ["connect's tag read", "connect", "inspect", "info", "snapshot", "kill's tag read"].slice(0, Expected === SandboxNotFoundError ? 5 : 6)) {
        expect(await typeOf(name)).toBe(Expected);
      }

      // Already gone, once a read agrees, is not a failure to kill, and not a kill either.
      let isGone = false;
      serve({
        "GET /sandboxes/sbx1": () => json(isGone ? 404 : 200, isGone ? { code: 404, message: "not found" } : running)(),
        "DELETE /sandboxes/sbx1": () => { isGone = true; return reply(); },
      });
      const sandbox = await open().connect("sbx1");
      expect(await open().kill("sbx1")).toBe(false);
      await sandbox.kill();

      // While a read still finds it, it is running, whatever the kill was told.
      serve({ "DELETE /sandboxes/sbx1": reply });
      expect((await thrown(() => open().kill("sbx1"))).constructor).toBe(SandboxUnreachableError);
      expect((await thrown(() => sandbox.kill())).constructor).toBe(SandboxUnreachableError);
    },
  );

  it("lists every page of what it started, running or paused", async () => {
    let page = 0;
    serve({ "GET /v2/sandboxes": () => new Response(JSON.stringify([running]), { headers: page++ ? {} : { "x-next-token": "two" } }) });
    expect(await open().listStarted()).toEqual(["sbx1", "sbx1"]);
    const queries = requests().map(({ url }) => decodeURIComponent(new URL(url).search));
    for (const query of queries) expect(query).toMatch(/state=running,paused/);
    expect(queries.map((query) => query.includes("nextToken=two"))).toEqual([false, true]);
  });

  it.each<[string, Reply]>([
    ["no body", () => new Response(null, { headers: { "Content-Length": "0" } })],
    ["no content", () => new Response(null, { status: 204 })],
    ["JSON null", json(200, null)],
    ["no list", json(200, {})],
    ["a page of a proxy's", () => new Response("<html></html>")],
  ])("takes a success with %s for no answer, not for an empty list", async (_what, reply) => {
    serve({ "GET /v2/sandboxes": reply, "GET /snapshots": reply });
    for (const call of [
      () => testE2bKey(KEY, {}), () => open().list({}), () => open().listStarted(), () => open().deleteSnapshot!("snap:1"),
    ]) expect((await thrown(call)).constructor).toBe(SandboxUnreachableError);

    // An empty list is an answer.
    serve({ "GET /v2/sandboxes": json(200, []), "GET /snapshots": json(200, []) });
    await testE2bKey(KEY, {});
    expect(await open().list({})).toEqual([]);
    expect(await open().listStarted()).toEqual([]);
    expect(await open().deleteSnapshot!("snap:1")).toBe(false);
  });

  it("leaves our own account's answers as the SDK reads them", async () => {
    serve({ "GET /v2/sandboxes": json(200, null) });
    expect(await createE2bProvider("e2b_our_key").list({})).toEqual([]);
  });

  it("never lists with an empty filter, which E2B refuses", async () => {
    serve();
    await testE2bKey(KEY, { requestTimeoutMs: 1_000 });
    await open().list({ limit: 1 });
    await open().listStarted();
    await open().deleteSnapshot!("snap:1");
    const lists = requests().filter(({ method }) => method === "GET").map(({ url }) => url.replace("https://api.e2b.app", ""));
    expect(lists).toEqual([
      "/v2/sandboxes?state=running&limit=1",
      "/v2/sandboxes?metadata=codenayaConnection%3Dconn1&state=running&limit=1",
      "/v2/sandboxes?metadata=codenayaConnection%3Dconn1&state=running,paused",
      "/snapshots",
    ]);
  });

  it("reports a snapshot that is already gone as not deleted", async () => {
    serve({ "DELETE /templates/snap%3A1": json(404, { code: 404, message: "not found" }) });
    expect(await open().deleteSnapshot!("snap:1")).toBe(false);
  });

  it("does not take a 404 in the body of another failure for one", async () => {
    const error = await failureOf("DELETE /sandboxes/sbx1", json(503, { code: 404, message: "no" }), (provider) => provider.kill("sbx1"));
    expect(error.constructor).toBe(SandboxUnreachableError);
  });

  it.each([
    ["still finds the sandbox", json(200, running), SandboxUnreachableError],
    ["fails without a reason", empty(503), SandboxUnreachableError],
    ["is refused", json(403, { code: 403, message: "blocked" }), SandboxAccountBlockedError],
  ])("does not report a kill when the read after it %s", async (_what, reply, Expected) => {
    let isKilled = false;
    const provider = open();
    serve({
      "GET /sandboxes/sbx1": () => (isKilled ? reply : json(200, running))(),
      "DELETE /sandboxes/sbx1": () => { isKilled = true; return new Response(null, { status: 204 }); },
    });
    const sandbox = await provider.connect("sbx1");

    expect((await thrown(() => provider.kill("sbx1"))).constructor).toBe(Expected);
    expect((await thrown(() => sandbox.kill())).constructor).toBe(Expected);
  });

  it("keeps the failure of one request out of another running beside it", async () => {
    serve();
    const sandbox = await open().connect("sbx1");
    let answer = (_response: Response) => {};
    serve({ "GET /files": () => new Promise((resolve) => { answer = resolve; }) });

    const read = sandbox.readFile("/a", "text");
    await vi.waitFor(() => expect(requests().at(-1)!.url).toContain("/files"));
    serve({ "POST /files": empty(503) });
    expect((await thrown(() => sandbox.writeFiles([{ path: "/a", data: "text" }]))).constructor).toBe(SandboxUnreachableError);
    answer(new Response("text"));
    expect(await read).toBe("text");

    // The other way round: the older one fails, and the newer one is not blamed.
    fetchMock.mockClear();
    serve({ "POST /files": () => new Promise((resolve) => { answer = resolve; }) });
    const write = thrown(() => sandbox.writeFiles([{ path: "/a", data: "text" }]));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    let finish = (_response: Response) => {};
    serve({ "GET /files": () => new Promise((resolve) => { finish = resolve; }) });
    const newer = sandbox.readFile("/a", "text");
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    answer(empty(503)());
    expect((await write).constructor).toBe(SandboxUnreachableError);
    finish(new Response("text"));
    expect(await newer).toBe("text");
  });
});

describe("failures inside a user's sandbox, which never prove that it is gone", () => {
  const inside = [...COMMANDS, ...FILES];
  const commandFailure = (route: string, reply: Reply, call: (sandbox: Sandbox) => Promise<unknown>) =>
    failureOf(route, reply, (_provider, sandbox) => call(sandbox));

  it.each(inside)("types what %s fails with", async (name, route, call) => {
    const isStream = name === "run" || name === "start";
    for (const reply of [empty, (status: number) => json(status, { message: "no" })]) {
      for (const status of [502, 503, 504]) {
        const error = await commandFailure(route, reply(status), call);
        expect(error.constructor).toBe(SandboxUnreachableError);
        expect(error.message).not.toContain("not running");
      }
      // For run and start the SDK replaces the 429 with its own "not running" error.
      expect((await commandFailure(route, reply(429), call)).constructor).toBe(isStream ? SandboxUnreachableError : SandboxRateLimitError);
      // The sandbox's own refusal says nothing about the key or the account.
      for (const status of [401, 403]) {
        expect([Error, SandboxConfigError]).toContain((await commandFailure(route, reply(status), call)).constructor);
      }
    }
    expect((await commandFailure(route, async () => { throw new TypeError("fetch failed"); }, call)).constructor).toBe(SandboxUnreachableError);
    expect((await commandFailure(route, async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }, call)).constructor)
      .toBe(SandboxTimeoutError);
  });

  /** envd's reply to a command: length-prefixed JSON messages, the last one flagged as the end. */
  const stream = (end: unknown, ...messages: unknown[]) => () => new Response(
    Buffer.concat([...messages, end].map((message, index) => {
      const data = Buffer.from(JSON.stringify(message));
      const head = Buffer.alloc(5);
      head.writeUInt8(index === messages.length ? 2 : 0);
      head.writeUInt32BE(data.length, 1);
      return Buffer.concat([head, data]);
    })),
    { headers: { "Content-Type": "application/connect+json" } },
  );
  const started = { event: { start: { pid: 7 } } };

  it("still runs a command, and reports its exit code", async () => {
    serve({
      "POST /process.Process/Start": stream({}, started,
        { event: { data: { stdout: Buffer.from("hi").toString("base64") } } }, { event: { end: { exitCode: 3, exited: true } } }),
    });
    const sandbox = await open().connect("sbx1");
    expect(await sandbox.run("echo hi")).toEqual({ exitCode: 3, stdout: "hi", stderr: "" });
    expect(await sandbox.start("echo hi")).toEqual({ pid: 7 });
  });

  it.each([["unavailable", SandboxUnreachableError], ["resource_exhausted", SandboxRateLimitError]])(
    "types a command cut off as %s", async (code, Expected) => {
      const reply = stream({ error: { code, message: "no" } }, started);
      expect((await commandFailure("POST /process.Process/Start", reply, (sandbox) => sandbox.run("true"))).constructor).toBe(Expected);
    },
  );
});
