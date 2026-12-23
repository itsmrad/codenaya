import { inspect } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createUserE2bProvider } from "./e2b";
import {
  SandboxAccountBlockedError, SandboxConfigError, SandboxImageNotFoundError, SandboxKeyRejectedError,
  SandboxNotFoundError, SandboxRateLimitError, SandboxTimeoutError, SandboxUnreachableError,
} from "./types";

// The real SDK over a faked network: what a user's key is sent with, and where to, is the
// SDK's doing, so a mocked SDK could not show it.

const KEY = "e2b_users_own_key";
const fetchMock = vi.fn<(request: Request | URL | string, init?: RequestInit) => Promise<Response>>();

/** Every request made, whichever way the SDK passed it to fetch. */
const requests = () => fetchMock.mock.calls.map(([input, init]) => (input instanceof Request ? input : new Request(input, init)));
const answer = (status: number, body: unknown) =>
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));

const running = {
  sandboxID: "sbx1", templateID: "t", envdVersion: "0.5.2", envdAccessToken: "envd", state: "running", metadata: { a: "1" },
  startedAt: new Date().toISOString(), endAt: new Date(Date.now() + 60_000).toISOString(),
};
const create = { timeoutMs: 60_000, metadata: {} };
/** With a build id, which must arrive as it is. */
const template = "theirtemplate:0b1c2d3e";
const open = (apiKey = KEY) => createUserE2bProvider({ apiKey, template });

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
    answer(200, running);
    const provider = open(` ${KEY}\n`);
    const created = await provider.create(create);
    await created.info();
    await created.kill();
    await (await provider.connect("sbx1")).info();
    await (await provider.inspect("sbx1")).kill();
    await provider.readMetadata("sbx1");
    await provider.kill("sbx1");
    answer(200, { snapshotID: "snap:1" });
    await provider.snapshot!(created);
    await provider.createFromSnapshot!("snap:1", create).catch(() => {});
    answer(200, [{ snapshotID: "snap:1" }]);
    await provider.list({ metadata: { a: "1" } }).catch(() => {});
    await provider.deleteSnapshot!("snap:1");

    expect(requests().map(({ method, url }) => `${method} ${url.replace(/\?.*/, "")}`)).toEqual([
      "POST https://api.e2b.app/sandboxes",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "DELETE https://api.e2b.app/sandboxes/sbx1",
      "POST https://api.e2b.app/sandboxes/sbx1/connect",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "DELETE https://api.e2b.app/sandboxes/sbx1",
      "GET https://api.e2b.app/sandboxes/sbx1",
      "DELETE https://api.e2b.app/sandboxes/sbx1",
      "POST https://api.e2b.app/sandboxes/sbx1/snapshots",
      "POST https://api.e2b.app/sandboxes",
      "GET https://api.e2b.app/v2/sandboxes",
      "GET https://api.e2b.app/snapshots",
      "DELETE https://api.e2b.app/templates/snap%3A1",
    ]);
    expect(await requests()[0].json()).toMatchObject({ templateID: template });
    for (const { headers } of requests()) {
      expect(headers.get("X-API-KEY")).toBe(KEY);
      expect(headers.get("Authorization")).toBeNull();
    }
  });

  it("never reaches the sandbox itself, which is on E2B's public domain", async () => {
    answer(200, running);
    const sandbox = await open().connect("sbx1");
    fetchMock.mockReset();
    answer(200, "text");

    await sandbox.readFile("/a", "text");

    const [request] = requests();
    expect(new URL(request.url).host).toBe("49983-sbx1.e2b.app");
    expect(inspect([...request.headers])).not.toContain(KEY);
    expect(await sandbox.previewUrl(4000)).toBe("https://4000-sbx1.e2b.app");
  });

  it.each(["", "   ", "\n", "e2b_a\nb", "e2b_é"])("is refused as %j before any request, never replaced with ours", (key) => {
    expect(() => open(key)).toThrow(SandboxConfigError);
    expect(() => open(key)).toThrow(/^The connected E2B account's key is empty or malformed$/);
  });

  it.each([["E2B_ACCESS_TOKEN", "our-token"], ["E2B_SANDBOX_URL", "https://ours.example"], ["E2B_DEBUG", "True"]])(
    "is not opened while %s is set, which no option can turn off", (name, value) => {
      vi.stubEnv(name, value);
      expect(() => open()).toThrow(SandboxConfigError);
      expect(() => open()).toThrow(name);
    },
  );
});

describe("a user's account's failures, as the real E2B SDK reports them", () => {
  // Opened inside each test, after the environment is stubbed.
  const provider = () => open();
  const byId = {
    connect: () => provider().connect("sbx1"),
    readMetadata: () => provider().readMetadata("sbx1"),
    inspect: () => provider().inspect("sbx1"),
  };
  const all = { create: () => provider().create(create), list: () => provider().list({}), kill: () => provider().kill("sbx1"), ...byId };

  const thrown = async (request: () => Promise<unknown>) => {
    try {
      await request();
    } catch (error) {
      return error as Error;
    }
    throw new Error("did not throw");
  };

  it.each([
    [401, SandboxKeyRejectedError],
    [403, SandboxAccountBlockedError],
    [429, SandboxRateLimitError],
    [502, SandboxUnreachableError],
    [503, SandboxUnreachableError],
    [504, SandboxUnreachableError],
    [500, Error],
  ])("types a %i from every call, and never repeats the key it echoes", async (status, Expected) => {
    answer(status, { code: status, message: `no: ${KEY}` });

    for (const request of Object.values(all)) {
      const error = await thrown(request);
      expect(error.constructor).toBe(Expected);
      expect(error.message).toContain("no: [key]");
      expect(inspect(error, { depth: null, showHidden: true })).not.toContain(KEY);
    }
  });

  it("tells a missing image from a missing sandbox, with or without a code in the body", async () => {
    for (const body of [{ code: 404, message: "not found" }, "not found"]) {
      answer(404, body);
      expect((await thrown(all.create)).constructor).toBe(SandboxImageNotFoundError);
      expect((await thrown(() => provider().createFromSnapshot!("snap:1", create))).constructor).toBe(SandboxImageNotFoundError);
      for (const request of Object.values(byId)) expect((await thrown(request)).constructor).toBe(SandboxNotFoundError);
    }
  });

  it.each([
    ["timed out", () => AbortSignal.timeout(0), SandboxTimeoutError],
    ["never connected", null, SandboxUnreachableError],
  ])("types a request that %s", async (_what, signal, Expected) => {
    fetchMock.mockImplementation(async () => {
      // What fetch itself rejects with, and a cause that has the key in it.
      if (!signal) throw new TypeError("fetch failed", { cause: new Error(`connect ${KEY}`) });
      const aborted = signal();
      await new Promise((resolve) => aborted.addEventListener("abort", resolve));
      throw aborted.reason;
    });

    for (const request of Object.values(all)) {
      const error = await thrown(request);
      expect(error.constructor).toBe(Expected);
      expect(inspect(error, { depth: null, showHidden: true })).not.toContain(KEY);
    }
  });

  it("types the same failures inside the sandbox, where a 401 or 403 says nothing about the key", async () => {
    answer(200, running);
    const sandbox = await provider().connect("sbx1");
    const inside = [() => sandbox.readFile("/a", "text"), () => sandbox.run("true"), () => sandbox.listCommands!()];
    const typesOf = (fake: () => Promise<Response>) => {
      fetchMock.mockImplementation(fake);
      return Promise.all(inside.map(async (request) => (await thrown(request)).constructor));
    };

    expect(await typesOf(async () => { throw new TypeError("fetch failed"); })).toEqual(inside.map(() => SandboxUnreachableError));
    expect(await typesOf(async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); }))
      .toEqual(inside.map(() => SandboxTimeoutError));
    answer(401, { message: "bad envd token" });
    expect((await thrown(inside[0])).constructor).toBe(SandboxConfigError);
    answer(403, { message: "no" });
    expect((await thrown(inside[0])).constructor).toBe(Error);
    answer(429, { message: "slow down" });
    expect((await thrown(inside[0])).constructor).toBe(SandboxRateLimitError);
  });
});

