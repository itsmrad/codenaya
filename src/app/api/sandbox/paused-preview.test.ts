/** Pausing a preview when its owner leaves, and waking it when they come back (#361). E2B and Convex are fakes. */
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = { sandboxId: string; projectId: string; bootId: string; state: "pausing" | "paused" | "awake" };
type Box = { sandboxId: string; state: "running" | "paused"; metadata: Record<string, string>; processes: number; files: Set<string>; env?: string };

const world = vi.hoisted(() => ({
  boxes: new Map<string, Box>(),
  rows: new Map<string, Row>(),
  convexCalls: [] as string[],
  e2bCalls: [] as string[],
  secret: "",
  failOn: "",
  pauseFails: false,
  proxySurvives: false,
}));

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: "user_1" }) }));
vi.mock("@/features/integrations/server/env/resolve-env", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveProjectEnv: async () => ({ publicEntries: [{ key: "VITE_KEY", value: world.secret }], secretEntries: [], failedKeys: [] }),
}));
vi.mock("@/features/sandbox-preview/server/write-binaries", () => ({ writeProjectBinaries: async () => [] }));
vi.mock("@/lib/convex-client", () => {
  const call = async (ref: never, args: Record<string, string>) => {
    const name = getFunctionName(ref);
    const row = world.rows.get(args.sandboxId);
    if (name.startsWith("pausedPreviews:")) world.convexCalls.push(name.split(":")[1]);
    switch (name) {
      case "system:getOwnedProject": return { _id: args.projectId, ownerId: "user_1" };
      case "runtimeHandles:getBootManifest": return { generation: 0, records: [] };
      case "runtimeHandles:listRevokedHandles": return [];
      case "pausedPreviews:startPause":
        if (row ? row.state !== "awake" || row.bootId !== args.bootId : args.bootId !== args.createdBootId) return false;
        world.rows.set(args.sandboxId, { sandboxId: args.sandboxId, projectId: args.projectId, bootId: args.bootId, state: "pausing" });
        return true;
      case "pausedPreviews:finishPause":
        if (row) row.state = "paused";
        return Boolean(row);
      case "pausedPreviews:getPaused":
        return [...world.rows.values()].find((row) => row.projectId === args.projectId && row.state !== "awake")?.sandboxId ?? null;
      case "pausedPreviews:claim":
        if (!row || row.state === "awake") return "gone";
        if (row.state === "pausing") return "pausing";
        Object.assign(row, { state: "awake", bootId: args.bootId });
        return "claimed";
      case "pausedPreviews:listDue": return [...world.rows.keys()];
      case "pausedPreviews:recordKill":
        if (args.killed) world.rows.delete(args.sandboxId);
        return null;
      default: return null;
    }
  };
  return { convex: { query: call, mutation: call } };
});
vi.mock("e2b", () => {
  class SandboxNotFoundError extends Error {}
  const find = (id: string) => {
    const box = world.boxes.get(id);
    if (!box) throw new SandboxNotFoundError("gone");
    return box;
  };
  const infoOf = (box: Box) => ({ ...box, endAt: new Date(Date.now() + 3_600_000), envdVersion: "0.5.0" });
  const handle = (box: Box) => ({
    sandboxId: box.sandboxId,
    getInfo: async () => infoOf(box),
    getHost: () => "4000-sbx.e2b.app",
    kill: async () => { world.e2bCalls.push(`kill ${box.sandboxId}`); world.boxes.delete(box.sandboxId); },
    files: {
      read: async () => "",
      write: async (files: { path: string; data: string }[]) => files.forEach(({ path, data }) => {
        box.files.add(path);
        if (path.endsWith("/.env")) box.env = data;
      }),
    },
    commands: {
      list: async () => Array.from({ length: box.processes }, (_, i) => ({ pid: 100 + i, cmd: "node", args: [], envs: {} })),
      kill: async () => true,
      run: async (command: string, options?: { background?: boolean }) => {
        if (world.failOn && command.includes(world.failOn)) return { exitCode: 1, stdout: "", stderr: "boom", ...(world.failOn = "", {}) };
        if (command === "node --version") return { exitCode: 0, stdout: "v22.12.0\n", stderr: "" };
        if (command.startsWith("kids()")) box.processes = Math.max(0, box.processes - 1);
        if (command.startsWith("find ")) { box.files.clear(); box.env = undefined; }
        if (command.includes(".connect({")) {
          const isProxy = command.includes("port:4000");
          return { exitCode: 0, stdout: (isProxy ? world.proxySurvives : true) ? "open" : "", stderr: "" };
        }
        if (options?.background) box.processes++;
        return { exitCode: 0, stdout: "", stderr: "", pid: 1 };
      },
    },
  });
  let created = 0;
  class Sandbox {
    constructor(opts: { sandboxId: string }) { return handle(find(opts.sandboxId)) as never; }
    static create = async (_template: string, { metadata }: { metadata: Record<string, string> }) => {
      const box: Box = { sandboxId: `sbx_${++created}`, state: "running", metadata, processes: 0, files: new Set() };
      world.e2bCalls.push(`create ${box.sandboxId}`);
      world.boxes.set(box.sandboxId, box);
      return handle(box);
    };
    static connect = async (id: string) => {
      world.e2bCalls.push(`connect ${id}`);
      const box = find(id);
      box.state = "running";
      return handle(box);
    };
    static getFullInfo = async (id: string) => { world.e2bCalls.push(`read ${id}`); return infoOf(find(id)); };
    static pause = async (id: string) => {
      world.e2bCalls.push(`pause ${id}`);
      if (world.pauseFails) throw new Error("503 ServiceBusyError");
      find(id).state = "paused";
      return true;
    };
    static kill = async (id: string) => { world.e2bCalls.push(`kill ${id}`); return world.boxes.delete(id); };
    static list = ({ limit, query }: { limit?: number; query: { metadata: Record<string, string> } }) => ({
      nextItems: async () => [...world.boxes.values()]
        .filter((box) => box.state === "running" && Object.entries(query.metadata).every(([key, value]) => box.metadata[key] === value))
        .slice(0, limit)
        .map(infoOf),
    });
  }
  const error = () => class extends Error {};
  return { Sandbox, SandboxNotFoundError, AuthenticationError: error(), RateLimitError: error(), TimeoutError: error(), CommandExitError: error() };
});

import { sweepPausedPreviews } from "@/features/sandbox-preview/server/paused-previews";
import { forgetSandbox } from "@/features/sandbox-preview/server/sandbox-registry";
import { resetRateLimits } from "@/lib/rate-limit";
import { DELETE, PATCH } from "./[sandboxId]/route";
import { POST } from "./route";

const params = (sandboxId: string) => ({ params: Promise.resolve({ sandboxId }) });
type Event = { type: string; sandboxId?: string; bootId?: string; data?: string; message?: string };

/** Boots until `ready` or the stream's end, as a tab does, then drops the stream. */
const boot = async (body: Record<string, unknown> = {}) => {
  const client = new AbortController();
  const response = await POST(new Request("http://localhost/api/sandbox", {
    method: "POST",
    body: JSON.stringify({ files: [{ path: "src/server.js", content: "x" }, { path: "package.json", content: '{"scripts":{"dev":"node src/server.js"}}' }], projectId: "proj_1", ...body }),
    signal: client.signal,
  }));
  if (!response.ok) return { status: response.status, events: [] as Event[], end: undefined };
  const reader = response.body!.getReader();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
    if (text.includes('"type":"ready"')) client.abort();
  }
  const events = text.trim().split("\n").map((line) => JSON.parse(line) as Event);
  return { status: 200, events, end: events.find(({ type }) => ["ready", "retry", "error", "resume"].includes(type)) };
};
const leave = (sandboxId: string, bootId?: string) =>
  DELETE(new Request(`http://localhost/api/sandbox/${sandboxId}${bootId ? `?leave=${bootId}` : ""}`, { method: "DELETE" }), params(sandboxId));
const bootAndLeave = async () => {
  const { end } = await boot();
  expect(end?.type).toBe("ready");
  expect((await leave(end!.sandboxId!, end!.bootId)).status).toBe(200);
  world.e2bCalls.length = 0;
  world.convexCalls.length = 0;
  return { id: end!.sandboxId!, bootId: end!.bootId! };
};
const addBox = (sandboxId: string, metadata: Record<string, string>) =>
  world.boxes.set(sandboxId, { sandboxId, state: "running", metadata, processes: 0, files: new Set() });

const realSetTimeout = globalThis.setTimeout;

beforeEach(() => {
  // Every boot gives the proxy 500 ms to bind; the fake one needs none.
  vi.stubGlobal("setTimeout", (run: () => void, ms?: number) => realSetTimeout(run, ms === 500 ? 5 : ms));
  vi.stubGlobal("fetch", async () => new Response("ok"));
  vi.stubEnv("E2B_API_KEY", "e2b-test");
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "internal");
  vi.stubEnv("SANDBOX_PAUSE_PREVIEWS", "true");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  resetRateLimits();
  world.boxes.clear();
  world.rows.clear();
  world.e2bCalls.length = 0;
  world.convexCalls.length = 0;
  Object.assign(world, { secret: "value-one-123", failOn: "", pauseFails: false, proxySurvives: false });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("with SANDBOX_PAUSE_PREVIEWS off", () => {
  beforeEach(() => vi.stubEnv("SANDBOX_PAUSE_PREVIEWS", ""));

  it("boots and leaves as before: no boot id, no tag, no row, a kill", async () => {
    const { end } = await boot();
    expect(end).toMatchObject({ type: "ready" });
    expect(end).not.toHaveProperty("bootId");
    expect(world.boxes.get(end!.sandboxId!)!.metadata).toEqual({ userId: "user_1", projectId: "proj_1" });

    // Also when a tab from before it was turned off still names its boot.
    await leave(end!.sandboxId!, "boot_1");
    expect(world.boxes.size).toBe(0);
    await boot();
    expect(world.convexCalls).toEqual([]);
    expect(world.e2bCalls.filter((call) => /pause|read/.test(call))).toEqual([]);
  });
});

describe("leaving", () => {
  it("pauses the preview, and a Restart's DELETE still kills it", async () => {
    const { id } = await bootAndLeave();
    expect(world.boxes.get(id)!.state).toBe("paused");
    const second = await boot();
    await leave(second.end!.sandboxId!);
    expect(world.boxes.size).toBe(0);
  });

  it("kills it when the pause fails", async () => {
    world.pauseFails = true;
    const { end } = await boot();
    await leave(end!.sandboxId!, end!.bootId);
    expect(world.boxes.size).toBe(0);
    expect(world.rows.size).toBe(0);
  });

  it("does not pause one that a newer boot has woken: a doubled leave of the old boot changes nothing", async () => {
    const { id, bootId } = await bootAndLeave();
    const { end } = await boot();
    expect(end).toMatchObject({ type: "ready", sandboxId: id });
    expect(end!.bootId).not.toBe(bootId);
    expect((await leave(id, bootId)).status).toBe(404);
    expect(world.boxes.get(id)!.state).toBe("running");
    // The new boot's own leave does.
    await leave(id, end!.bootId);
    expect(world.boxes.get(id)!.state).toBe("paused");
  });

  it("never pauses a sandbox that isn't a preview's: a share preview, a build check, a swarm worker", async () => {
    addBox("sbx_share", { userId: "user_1", projectId: "proj_1" });
    await leave("sbx_share", "boot_1");
    expect(world.boxes.has("sbx_share")).toBe(false);
    expect(world.e2bCalls).not.toContain("pause sbx_share");
  });

  it("leaves another user's sandbox alone", async () => {
    addBox("sbx_foreign", { userId: "user_2", projectId: "proj_2", bootId: "boot_1" });
    expect((await leave("sbx_foreign", "boot_1")).status).toBe(404);
    expect(world.boxes.get("sbx_foreign")!.state).toBe("running");
    expect(world.e2bCalls).toEqual(["read sbx_foreign"]);
  });
});

describe("coming back", () => {
  it("wakes the paused preview with nothing left of the last visit but its packages", async () => {
    const { id } = await bootAndLeave();
    const box = world.boxes.get(id)!;
    box.files.add("/home/user/app/deleted-since.js");
    expect(box.processes).toBeGreaterThan(0);
    expect(box.env).toContain("value-one-123");
    world.secret = "value-two-456";

    const { end } = await boot();

    expect(end).toMatchObject({ type: "ready", sandboxId: id });
    expect(world.e2bCalls.some((call) => call.startsWith("create"))).toBe(false);
    expect(box.files.has("/home/user/app/deleted-since.js")).toBe(false);
    expect(box.env).toContain("value-two-456");
    expect(box.env).not.toContain("value-one-123");
    // This boot's dev server and proxy, not the last one's as well.
    expect(box.processes).toBe(2);
  });

  it("reads whose sandbox it is before it connects", async () => {
    const { id } = await bootAndLeave();
    await boot();
    expect(world.e2bCalls.slice(0, 2)).toEqual([`read ${id}`, `connect ${id}`]);

    const next = await bootAndLeaveAgain(id);
    world.boxes.get(next)!.metadata.userId = "user_2";
    world.e2bCalls.length = 0;
    expect((await boot()).end).toEqual({ type: "retry" });
    expect(world.e2bCalls).not.toContain(`connect ${next}`);
  });
  const bootAndLeaveAgain = async (id: string) => {
    await leave(id, world.rows.get(`e2b:${id}`)!.bootId);
    return id;
  };

  it("does not wake a paused one through an id the browser sends", async () => {
    const { id } = await bootAndLeave();
    forgetSandbox(id);
    const sync = await PATCH(new Request("http://localhost/x", { method: "PATCH", body: '{"files":[{"path":"a.js","content":"x"}]}' }), params(id));
    expect(sync.status).toBe(404);
    expect((await boot({ resumeSandboxId: id })).end).toMatchObject({ type: "error", message: "Sandbox not found" });
    expect(world.boxes.get(id)!.state).toBe("paused");
    expect(world.e2bCalls).not.toContain(`connect ${id}`);
  });

  it("counts against the running limit, and stays paused when that refuses", async () => {
    const { id } = await bootAndLeave();
    for (const n of [2, 3, 4]) addBox(`sbx_other_${n}`, { userId: "user_1", projectId: `proj_${n}` });
    expect((await boot()).status).toBe(429);
    expect(world.boxes.get(id)!.state).toBe("paused");
    expect(world.rows.get(`e2b:${id}`)!.state).toBe("paused");
    world.boxes.delete("sbx_other_4");
    expect((await boot()).end).toMatchObject({ type: "ready", sandboxId: id });
  });

  it("a reload waits for the pause its own leave started, and doesn't kill or count that sandbox", async () => {
    const { id } = await bootAndLeave();
    for (const n of [2, 3]) addBox(`sbx_other_${n}`, { userId: "user_1", projectId: `proj_${n}` });
    const row = world.rows.get(`e2b:${id}`)!;
    row.state = "pausing";
    world.boxes.get(id)!.state = "running";
    setTimeout(() => { row.state = "paused"; world.boxes.get(id)!.state = "paused"; }, 300);
    expect((await boot()).end).toMatchObject({ type: "ready", sandboxId: id });
  });

  it("gives up on a pause that never ends", async () => {
    const { id } = await bootAndLeave();
    world.rows.get(`e2b:${id}`)!.state = "pausing";
    const real = Date.now.bind(Date);
    let skipped = 0;
    vi.spyOn(Date, "now").mockImplementation(() => real() + (world.convexCalls.includes("claim") ? (skipped += 3_000) : 0));
    expect((await boot()).end).toEqual({ type: "retry" });
    expect(world.boxes.has(id)).toBe(false);
  });

  it("two tabs at once: one gets it, the other a new one", async () => {
    const { id } = await bootAndLeave();
    const tabs = await Promise.all([boot(), boot()]);
    const ids = tabs.map(({ end }) => end?.sandboxId);
    expect(tabs.map(({ end }) => end?.type)).toEqual(["ready", "ready"]);
    expect(ids.filter((sandboxId) => sandboxId === id)).toHaveLength(1);
    expect(new Set(ids).size).toBe(2);
  });

  it.each([
    ["the sandbox is gone", (id: string) => { world.boxes.delete(id); }],
    ["the last visit's proxy still holds the port", () => { world.proxySurvives = true; }],
    ["its files can't be cleared", () => { world.failOn = "find "; }],
    ["the install fails", () => { world.failOn = "npm install"; }],
  ])("starts over on a new one, without an error, when %s", async (_case, breakIt) => {
    const { id } = await bootAndLeave();
    breakIt(id);
    const failed = await boot();
    expect(failed.end).toEqual({ type: "retry" });
    expect(failed.events.some(({ type, data }) => type === "error" || data?.includes("Error"))).toBe(false);
    expect(world.boxes.has(id)).toBe(false);

    const again = await boot();
    expect(again.end!.type).toBe("ready");
    expect(again.end!.sandboxId).not.toBe(id);
  });

  it("a Restart gets a new sandbox", async () => {
    const { id } = await bootAndLeave();
    const { end } = await boot({ fresh: true });
    expect(end!.type).toBe("ready");
    expect(end!.sandboxId).not.toBe(id);
    expect(world.convexCalls).toEqual(["discard"]);
  });
});

it("the sweep kills what is due and drops its row, and tries a failed kill again later", async () => {
  const { id } = await bootAndLeave();
  world.rows.set("e2b:sbx_already_gone", { ...world.rows.get(`e2b:${id}`)!, sandboxId: "e2b:sbx_already_gone" });
  world.rows.set("not an id", { ...world.rows.get(`e2b:${id}`)!, sandboxId: "not an id" });
  await sweepPausedPreviews("internal");
  expect(world.boxes.size).toBe(0);
  expect(world.rows.size).toBe(0);
});
