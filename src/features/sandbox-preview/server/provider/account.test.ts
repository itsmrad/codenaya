import { beforeEach, describe, expect, it, vi } from "vitest";

/** E2B's side: each key opens its own account, and two accounts may use the same sandbox id. */
const e2b = vi.hoisted(() => {
  type Row = { metadata: Record<string, string>; state: "running" | "paused"; endAt: Date };
  type Opts = { apiKey: string; metadata?: Record<string, string>; query?: { metadata?: Record<string, string>; state?: string[] }; nextToken?: string; sandboxId?: string; requestTimeoutMs?: number };
  class NotFound extends Error {}
  const accounts = new Map<string, Map<string, Row>>();
  const snapshots = new Map<string, string[]>();
  /** Every request, in order: what it did, with which key, to what. */
  const calls: string[] = [];
  const timeouts: (number | undefined)[] = [];
  const request = (what: string, { apiKey, requestTimeoutMs }: Opts, id = "") => {
    calls.push(`${what} ${apiKey} ${id}`.trim());
    timeouts.push(requestTimeoutMs);
    return accounts.get(apiKey)!;
  };
  const found = (row: Row | undefined) => {
    if (!row) throw new NotFound("not found");
    return row;
  };
  const Sandbox = Object.assign(
    vi.fn(function (opts: Opts) { return { sandboxId: opts.sandboxId }; }),
    {
      create: vi.fn(async (_from: string, opts: Opts) => {
        request("create", opts).set("new", { metadata: opts.metadata!, state: "running", endAt: new Date(Date.now() + 60_000) });
        return { sandboxId: "new" };
      }),
      connect: vi.fn(async (id: string, opts: Opts) => {
        const row = found(request("connect", opts, id).get(id));
        row.state = "running";
        row.endAt = new Date(Date.now() + 3_600_000);
        return { sandboxId: id };
      }),
      getFullInfo: vi.fn(async (id: string, opts: Opts) => found(request("get", opts, id).get(id))),
      // Pages of two.
      list: vi.fn((opts: Opts) => {
        const pages = {
          nextToken: undefined as string | undefined,
          nextItems: async () => {
            const start = Number(opts.nextToken ?? 0);
            const found = [...request("list", opts)].filter(([, row]) =>
              opts.query!.state!.includes(row.state) &&
              Object.entries(opts.query?.metadata ?? {}).every(([key, value]) => row.metadata[key] === value));
            if (start + 2 < found.length) pages.nextToken = String(start + 2);
            return found.slice(start, start + 2).map(([sandboxId, row]) => ({ sandboxId, ...row }));
          },
        };
        return pages;
      }),
      pause: vi.fn(async (id: string, opts: Opts) => { found(request("pause", opts, id).get(id)).state = "paused"; return true; }),
      kill: vi.fn(async (id: string, opts: Opts) => request("kill", opts, id).delete(id)),
      createSnapshot: vi.fn(async (id: string, opts: Opts) => {
        request("snapshot", opts, id);
        return { snapshotId: "snap:1" };
      }),
      listSnapshots: vi.fn((opts: Opts & { nextToken?: string }) => {
        const page = Number(opts.nextToken ?? 0);
        const ids = snapshots.get(opts.apiKey) ?? [];
        return {
          nextItems: async () => { request("list-snapshots", opts); return ids.slice(page, page + 1).map((snapshotId) => ({ snapshotId })); },
          nextToken: page + 1 < ids.length ? String(page + 1) : undefined,
        };
      }),
      deleteSnapshot: vi.fn(async (id: string, opts: Opts) => { request("delete-template", opts, id); return true; }),
    },
  );
  return { accounts, snapshots, calls, timeouts, Sandbox, NotFound };
});

vi.mock("e2b", () => ({
  Sandbox: e2b.Sandbox, SandboxNotFoundError: e2b.NotFound,
  AuthenticationError: class extends Error {}, RateLimitError: class extends Error {},
  TimeoutError: class extends Error {}, CommandExitError: class extends Error {},
}));

import { CONNECTION_TAG, EXPIRY_TAG, KEPT_TAG } from "./account";
import { createE2bProvider, openUserE2bProvider } from "./e2b";
import { toPublicSandboxId } from "./ids";
import { type Sandbox, SandboxConfigError, SandboxNotFoundError, SandboxTimeoutError, SandboxUnreachableError } from "./types";

const TTL = { timeoutMs: 60_000 };
const row = (metadata: Record<string, string>, state: "running" | "paused" = "running") =>
  ({ metadata: { [EXPIRY_TAG]: String(Date.now() + 3_600_000), ...metadata }, state, endAt: new Date(Date.now() + 60_000) });
const rowsOf = (key: string) => e2b.accounts.get(key)!;

const conn1 = (template?: string) => openUserE2bProvider("conn1", { apiKey: "key1", template });
const conn2 = () => openUserE2bProvider("conn2", { apiKey: "key2" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  for (const name of ["E2B_ACCESS_TOKEN", "E2B_SANDBOX_URL", "E2B_DEBUG"]) vi.stubEnv(name, "");
  vi.stubEnv("E2B_TEMPLATE", "our-private-template");
  e2b.calls.length = e2b.timeouts.length = 0;
  e2b.snapshots.clear();
  e2b.accounts.clear();
  e2b.accounts.set("key1", new Map([
    ["same", row({ [CONNECTION_TAG]: "conn1", projectId: "p1" })],
    ["theirs", row({ projectId: "p1" })],
    // The user's account, connected a second time.
    ["other", row({ [CONNECTION_TAG]: "conn9", projectId: "p1" })],
  ]));
  e2b.accounts.set("key2", new Map([["same", row({ [CONNECTION_TAG]: "conn2" })]]));
});

describe("a user's account", () => {
  it.each<[string, () => Promise<Sandbox>, string]>([
    ["create", () => conn1("tpl").create({ ...TTL, metadata: {} }), "new"],
    ["connect", () => conn1().connect("same"), "same"],
    ["inspect", () => conn1().inspect!("same"), "same"],
    ["createFromSnapshot", () => conn1().createFromSnapshot!("snap:1", { ...TTL, metadata: {} }), "new"],
  ])("names the connection on the handle from %s", async (_method, open, id) => {
    expect(toPublicSandboxId(await open())).toBe(`e2b~conn1:${id}`);
  });

  it("names the connection on itself and on every listed sandbox", async () => {
    const provider = conn1();
    expect(provider).toMatchObject({ id: "e2b", account: "conn1" });
    expect(await provider.list({})).toEqual([expect.objectContaining({ id: "same", account: "conn1" })]);
  });

  it.each(["", "a:b", "a~b", " "])("refuses the connection id %j, which would read as ours or as none", (id) => {
    expect(() => openUserE2bProvider(id, { apiKey: "key1" })).toThrow(SandboxConfigError);
  });

  it("tags every create, over a caller's own value", async () => {
    const metadata = { userId: "u1", [CONNECTION_TAG]: "conn2" };
    await conn1("tpl").create({ ...TTL, metadata });
    await conn1().createFromSnapshot!("snap:1", { ...TTL, metadata });

    expect(e2b.Sandbox.create.mock.calls.map(([from, opts]) => [from, opts.metadata])).toEqual([
      ["tpl", { userId: "u1", [CONNECTION_TAG]: "conn1", [EXPIRY_TAG]: expect.any(String) }],
      ["snap:1", { userId: "u1", [CONNECTION_TAG]: "conn1", [EXPIRY_TAG]: expect.any(String) }],
    ]);
  });

  it("finds all it started, on every page and paused ones too, but nothing of the user's", async () => {
    rowsOf("key1").set("a", row({ [CONNECTION_TAG]: "conn1" })).set("b", row({ [CONNECTION_TAG]: "conn1" }, "paused")).set("c", row({ [CONNECTION_TAG]: "conn1" }));
    expect(await conn1().listStarted()).toEqual(["same", "a", "b", "c"]);
    expect(e2b.calls).toEqual(["list key1", "list key1"]);
  });

  it("leaves out the user's own there too, should E2B ignore the query", async () => {
    e2b.Sandbox.list.mockReturnValueOnce({ nextToken: undefined, nextItems: async () => [...rowsOf("key1")].map(([sandboxId, info]) => ({ sandboxId, ...info })) });
    expect(await conn1().listStarted()).toEqual(["same"]);
  });

  it("gives every page of that list one shared budget", async () => {
    vi.useFakeTimers();
    for (const id of ["a", "b", "c"]) rowsOf("key1").set(id, row({ [CONNECTION_TAG]: "conn1" }));
    const list = e2b.Sandbox.list.getMockImplementation()!;
    e2b.Sandbox.list.mockImplementationOnce((opts) => {
      const pages = list(opts);
      const { nextItems } = pages;
      pages.nextItems = async () => { vi.advanceTimersByTime(1_000); return nextItems(); };
      return pages;
    });
    await expect(conn1().listStarted({ requestTimeoutMs: 1_000 })).rejects.toBeInstanceOf(SandboxTimeoutError);
    expect(e2b.calls).toEqual(["list key1"]);
  });

  it("ends a sandbox an hour after its create, however often it is connected to", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const day = 24 * 3_600_000;
    await conn1("tpl").create({ timeoutMs: day, metadata: { [EXPIRY_TAG]: "9999999999999" } });
    expect(e2b.Sandbox.create.mock.calls[0][1]).toMatchObject({ timeoutMs: 3_600_000, metadata: { [EXPIRY_TAG]: "4600000" } });

    const lifetimes = () => e2b.Sandbox.connect.mock.calls.map(([, opts]) => (opts as { timeoutMs?: number }).timeoutMs);
    await conn1().connect("new");
    await conn1().connect("new", { timeoutMs: day });
    vi.setSystemTime(4_600_000 - 1_000);
    await conn1().connect("new");
    expect(lifetimes()).toEqual([5 * 60_000, 3_600_000, 1_000]);

    vi.setSystemTime(4_600_000);
    await expect(conn1().connect("new", { timeoutMs: day })).rejects.toBeInstanceOf(SandboxNotFoundError);
    rowsOf("key1").set("undated", { ...row({}), metadata: { [CONNECTION_TAG]: "conn1" } });
    await expect(conn1().connect("undated")).rejects.toBeInstanceOf(SandboxNotFoundError);
    expect(lifetimes()).toHaveLength(3);
    // It can still be killed.
    expect(await conn1().kill("new")).toBe(true);
  });

  it("gives one that pauses at its timeout no end, and wakes it for a session at a time", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    await conn1("tpl").create({ ...TTL, metadata: {}, pauseOnTimeout: true });
    expect(e2b.Sandbox.create.mock.calls[0][1].metadata).toEqual({ [CONNECTION_TAG]: "conn1", [KEPT_TAG]: "true" });
    vi.advanceTimersByTime(30 * 24 * 3_600_000);
    await conn1().connect("new", { timeoutMs: 24 * 3_600_000 });
    expect(e2b.Sandbox.connect.mock.calls[0][1]).toMatchObject({ timeoutMs: 3_600_000 });
  });

  it("reads, pauses and finds only what it started", async () => {
    rowsOf("key1").set("mine", row({ [CONNECTION_TAG]: "conn1", a: "1" }, "paused"));
    expect(await conn1().readMetadata!("mine")).toMatchObject({ a: "1" });
    expect(await conn1().listEvery!({ a: "1", [CONNECTION_TAG]: "conn9" })).toEqual([expect.objectContaining({ id: "mine", account: "conn1" })]);
    for (const id of ["theirs", "other"]) {
      await expect(conn1().readMetadata!(id)).rejects.toBeInstanceOf(SandboxNotFoundError);
      await expect(conn1().pause!(id)).rejects.toBeInstanceOf(SandboxNotFoundError);
    }
    expect(e2b.calls.filter((call) => call.startsWith("pause"))).toEqual([]);
    await conn1().pause!("same");
    expect(e2b.calls.at(-1)).toBe("pause key1 same");
  });

  it("lists by the tag, over a caller's own value", async () => {
    const metadata = { projectId: "p1", [CONNECTION_TAG]: "conn9" };
    expect((await conn1().list({ metadata, limit: 5 })).map(({ id }) => id)).toEqual(["same"]);
    expect(e2b.Sandbox.list).toHaveBeenCalledWith(expect.objectContaining({
      limit: 5, query: { metadata: { projectId: "p1", [CONNECTION_TAG]: "conn1" }, state: ["running"] },
    }));
  });

  it("drops a listed sandbox without the tag, should E2B ignore the query", async () => {
    e2b.Sandbox.list.mockReturnValueOnce({ nextToken: undefined, nextItems: async () => [...rowsOf("key1")].map(([sandboxId, info]) => ({ sandboxId, ...info })) });
    expect((await conn1().list({})).map(({ id }) => id)).toEqual(["same"]);
  });

  it.each(["theirs", "other", "gone"])("treats %s as no such sandbox, and changes nothing on the account", async (id) => {
    const before = structuredClone(rowsOf("key1"));

    await expect(conn1().connect(id, TTL)).rejects.toBeInstanceOf(SandboxNotFoundError);
    await expect(conn1().inspect!(id)).rejects.toBeInstanceOf(SandboxNotFoundError);
    expect(await conn1().kill(id)).toBe(false);

    expect(e2b.calls).toEqual([`get key1 ${id}`, `get key1 ${id}`, `get key1 ${id}`]);
    expect(rowsOf("key1")).toEqual(before);
  });

  it("checks the tag first, and that a killed sandbox is gone, with no extra read for inspect", async () => {
    await conn1().connect("same", TTL);
    await conn1().inspect!("same");
    expect(await conn1().kill("same")).toBe(true);

    expect(e2b.calls).toEqual(["get key1 same", "connect key1 same", "get key1 same", "get key1 same", "kill key1 same", "get key1 same"]);
  });

  it("kills a tagged sandbox the user has paused, rather than calling it gone", async () => {
    rowsOf("key1").set("same", row({ [CONNECTION_TAG]: "conn1" }, "paused"));
    expect(await conn1().kill("same")).toBe(true);
    expect(rowsOf("key1").has("same")).toBe(false);
  });

  it("does not report a kill when the tag can't be read", async () => {
    e2b.Sandbox.getFullInfo.mockRejectedValue(new Error("403: blocked"));
    await expect(conn1().kill("same")).rejects.toThrow("403: blocked");
    expect(e2b.Sandbox.kill).not.toHaveBeenCalled();
    e2b.Sandbox.getFullInfo.mockReset();
  });

  it("reports a sandbox that ends between the check and the kill as already gone", async () => {
    e2b.Sandbox.kill.mockImplementationOnce(async (id, { apiKey }) => {
      rowsOf(apiKey).delete(id);
      throw new e2b.NotFound("not found");
    });
    expect(await conn1().kill("same")).toBe(false);
  });

  it("does not call a sandbox gone that a read after the kill's 404 still finds", async () => {
    e2b.Sandbox.kill.mockRejectedValueOnce(new e2b.NotFound("not found"));
    await expect(conn1().kill("same")).rejects.toBeInstanceOf(SandboxUnreachableError);
  });

  it("does not report a kill, by id or on the handle, while the sandbox is still there", async () => {
    const sandbox = await conn1().connect("same");
    e2b.Sandbox.kill.mockResolvedValueOnce(true).mockResolvedValueOnce(true);

    await expect(conn1().kill("same")).rejects.toBeInstanceOf(SandboxUnreachableError);
    await expect(sandbox.kill()).rejects.toBeInstanceOf(SandboxUnreachableError);
    await sandbox.kill();
    expect(rowsOf("key1").has("same")).toBe(false);
    // Already gone, as E2B's own handle treats it.
    await sandbox.kill();
  });

  it("keeps two accounts with the same native id apart", async () => {
    await conn1().kill("same");
    expect(e2b.calls.every((call) => call.includes("key1"))).toBe(true);
    expect(rowsOf("key2").has("same")).toBe(true);
    expect(toPublicSandboxId(await conn2().connect("same"))).toBe("e2b~conn2:same");
  });

  it("gives the requests of a handle's kill one shared budget", async () => {
    const sandbox = await conn1().connect("same");
    vi.useFakeTimers();
    e2b.timeouts.length = e2b.calls.length = 0;
    e2b.Sandbox.kill.mockImplementationOnce(async () => { vi.advanceTimersByTime(400); return true; });
    await expect(sandbox.kill({ requestTimeoutMs: 1_000 })).rejects.toBeInstanceOf(SandboxUnreachableError);
    expect(e2b.timeouts).toEqual([600]);

    // Nothing left to check with is not a kill either.
    e2b.Sandbox.kill.mockImplementationOnce(async () => { vi.advanceTimersByTime(1_000); return true; });
    await expect(sandbox.kill({ requestTimeoutMs: 1_000 })).rejects.toBeInstanceOf(SandboxTimeoutError);
  });

  it.each(["connect", "kill"] as const)("gives %s's requests one shared budget", async (method) => {
    vi.useFakeTimers();
    const getFullInfo = e2b.Sandbox.getFullInfo.getMockImplementation()!;
    e2b.Sandbox.getFullInfo.mockImplementationOnce(async (id, opts) => { vi.advanceTimersByTime(400); return getFullInfo(id, opts); });
    await conn1()[method]("same", { requestTimeoutMs: 1_000 });
    expect(e2b.timeouts).toEqual(method === "kill" ? [1_000, 600, 600] : [1_000, 600]);

    if (method === "kill") rowsOf("key1").set("same", row({ [CONNECTION_TAG]: "conn1" }));
    e2b.calls.length = 0;
    e2b.Sandbox.getFullInfo.mockImplementationOnce(async (id, opts) => { vi.advanceTimersByTime(1_000); return getFullInfo(id, opts); });
    await expect(conn1()[method]("same", { requestTimeoutMs: 1_000 })).rejects.toBeInstanceOf(SandboxTimeoutError);
    expect(e2b.calls).toEqual(["get key1 same"]);
  });
});

describe("snapshots on a user's account", () => {
  it("snapshots its own handle, and refuses ours or another connection's", async () => {
    const own = await conn1().connect("same");
    const others = [await conn2().connect("same"), await createE2bProvider("key1").connect("same"), { ...own, provider: "blaxel" as const }];
    e2b.calls.length = 0;

    for (const sandbox of others) await expect(conn1().snapshot!(sandbox)).rejects.toThrow("Not a sandbox of this connection");
    await expect(createE2bProvider("our_key").snapshot!(own)).rejects.toThrow("Not a sandbox of this E2B account: e2b~conn1");
    expect(e2b.calls).toEqual([]);

    expect(await conn1().snapshot!(own)).toBe("snap:1");
    expect(e2b.calls).toEqual(["snapshot key1 same"]);
  });

  it("deletes a snapshot found on any page, but never a template of the user's", async () => {
    e2b.snapshots.set("key1", ["snap:0", "snap:1", "snap:2"]);

    expect(await conn1().deleteSnapshot!("snap:1")).toBe(true);
    expect(e2b.calls).toEqual(["list-snapshots key1", "list-snapshots key1", "delete-template key1 snap:1"]);

    e2b.calls.length = 0;
    expect(await conn1().deleteSnapshot!("their-template")).toBe(false);
    expect(e2b.calls).toEqual(["list-snapshots key1", "list-snapshots key1", "list-snapshots key1"]);
  });
});

// E2B_TEMPLATE is set throughout: ours must never be what a user's account creates from.
describe("the template on a user's account", () => {
  it.each(["theirtemplate", "theirtemplate:0b1c2d3e"])("is the connection's own, unchanged (%s)", async (template) => {
    await conn1(template).create({ ...TTL, metadata: {} });
    expect(e2b.Sandbox.create).toHaveBeenCalledWith(template, expect.anything());
  });

  it.each([undefined, "", "  "])("is never defaulted (%j)", async (template) => {
    await expect(conn1(template).create({ ...TTL, metadata: {} })).rejects.toBeInstanceOf(SandboxConfigError);
    expect(e2b.calls).toEqual([]);
  });

  it("is never the caller's", async () => {
    for (const provider of [conn1(), conn1("tpl")]) {
      await expect(provider.create({ ...TTL, image: "our-private-template", metadata: {} })).rejects.toBeInstanceOf(SandboxConfigError);
    }
    expect(e2b.calls).toEqual([]);
  });
});
