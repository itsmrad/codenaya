/// <reference types="vite/client" />
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";

import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// POST /api/agent-machine: the real Convex functions and the real provider over a faked E2B, where a key opens
// the account it belongs to. What the commands do inside a machine is shown by container.test.ts.

const e2b = vi.hoisted(() => {
  type Box = { metadata: Record<string, string>; state: "running" | "paused"; commands: string[]; signedIn: boolean; opts: Record<string, unknown> };
  type Opts = { apiKey: string; metadata: Record<string, string>; timeoutMs?: number; query: { metadata: Record<string, string>; state?: string[] }; sandboxId: string };
  class NotFound extends Error {}
  class RateLimit extends Error {}
  const accounts = new Map<string, Map<string, Box>>();
  const state = {
    nextId: 0,
    calls: [] as string[],
    /** Runs ahead of a request or a command; what it throws is E2B's answer. */
    before: (() => {}) as (what: string) => unknown,
    /** What each run of Claude Code prints, in turn. */
    runs: [] as string[],
  };
  const request = async (what: string, { apiKey }: { apiKey: string }, id = "") => {
    state.calls.push(`${what} ${id}`.trim());
    await state.before(what);
    return accounts.get(apiKey)!;
  };
  const find = async (what: string, opts: Opts, id: string) => {
    const box = (await request(what, opts, id)).get(id);
    if (!box) throw new NotFound("gone");
    return box;
  };
  const infoOf = (box: Box) => ({ ...box, endAt: new Date(Date.now() + 600_000) });
  const handle = (sandboxId: string, opts: Opts) => ({
    sandboxId,
    getHost: (port: number) => `${port}-${sandboxId}.example`,
    getInfo: async () => infoOf(await find("get", opts, sandboxId)),
    files: { write: async () => {} },
    commands: {
      run: async (command: string, { user }: { user?: string } = {}) => {
        await state.before(command);
        const box = accounts.get(opts.apiKey)!.get(sandboxId)!;
        box.commands.push(`${user}: ${command}`);
        if (command.includes("auth logout")) box.signedIn = false;
        // Claude Code names the account here, which nothing of ours may pass on.
        const isRefused = (command.includes("auth status") && !box.signedIn) || (command.includes("/version)") && !box.commands.some((earlier) => earlier.includes("setup.sh")));
        return { pid: 1, exitCode: isRefused ? 1 : 0, stdout: command.includes("run.sh /") ? state.runs.shift() ?? "" : "alice@claude.example", stderr: "" };
      },
    },
  });
  const Sandbox = Object.assign(function (opts: Opts) { return handle(opts.sandboxId, opts); }, {
    create: async (_from: string, opts: Opts) => {
      const id = `box${++state.nextId}`;
      (await request("create", opts, id)).set(id, { metadata: opts.metadata, state: "running", commands: [], signedIn: false, opts: { ...opts } });
      return handle(id, opts);
    },
    connect: async (id: string, opts: Opts) => {
      (await find("connect", opts, id)).state = "running";
      return handle(id, opts);
    },
    getFullInfo: async (id: string, opts: Opts) => infoOf(await find("get", opts, id)),
    pause: async (id: string, opts: Opts) => { (await find("pause", opts, id)).state = "paused"; return true; },
    kill: async (id: string, opts: Opts) => (await request("kill", opts, id)).delete(id),
    list: (opts: Opts) => ({
      nextToken: undefined,
      nextItems: async () => [...(await request("list", opts))]
        .filter(([, box]) => (opts.query.state ?? ["running"]).includes(box.state) && Object.entries(opts.query.metadata).every(([key, value]) => box.metadata[key] === value))
        .map(([sandboxId, box]) => ({ sandboxId, ...infoOf(box) })),
    }),
  });
  return { accounts, state, Sandbox, NotFound, RateLimit };
});
const mocks = vi.hoisted(() => ({ convex: undefined as unknown, auth: vi.fn() }));

vi.mock("e2b", () => {
  const error = () => class extends Error {};
  return { Sandbox: e2b.Sandbox, SandboxNotFoundError: e2b.NotFound, AuthenticationError: error(), RateLimitError: e2b.RateLimit, TimeoutError: error(), CommandExitError: error() };
});
vi.mock("@/lib/convex-client", () => ({
  convex: new Proxy({}, { get: (_target, name: string) => Reflect.get(mocks.convex as object, name) }),
}));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));

import { MACHINE_START_MS, MAX_AGENT_MACHINES } from "@/features/agent-machine/machine";
import { checkConnectors, sweepAgentMachines } from "@/features/agent-machine/server/machines";
import { sealProviderKey } from "@/features/ai-providers/server/sealed-key";
import { clearDekCache, resetSecretSealer } from "@/features/integrations/server/crypto";
import { getProvider } from "@/features/sandbox-preview/server/provider/registry";
import { resetRateLimits } from "@/lib/rate-limit";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import schema from "../../../../convex/schema";
import { POST } from "./route";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const internalKey = "test-internal-key";
const [ALICE, BOB] = ["user_alice", "user_bob"];
const ORIGIN = "https://codenaya.test";

let t: TestConvex<typeof schema>;
let project: Id<"projects">;
const logged = vi.fn();
const seen: string[] = [];

const send = async (body: object, { userId = ALICE, origin = ORIGIN }: { userId?: string | null; origin?: string } = {}) => {
  mocks.auth.mockResolvedValue({ userId });
  const response = await POST(new Request(`${ORIGIN}/api/agent-machine`, {
    method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify({ projectId: project, ...body }),
  }));
  const text = await response.text();
  seen.push(text);
  return { status: response.status, body: JSON.parse(text) as Record<string, unknown> };
};
const open = (more: object = {}, as?: Parameters<typeof send>[1]) => send({ action: "open", command: "login", ...more }, as);
const newProject = (ownerId = ALICE) => t.run((ctx) => ctx.db.insert("projects", { name: "p", ownerId, updatedAt: 0 }));
const rows = () => t.run((ctx) => ctx.db.query("agentMachines").collect());
const boxes = (key = "key-ours") => e2b.accounts.get(key)!;
const onlyBox = (key?: string) => { expect(boxes(key).size).toBe(1); return [...boxes(key).values()][0]; };

beforeEach(() => {
  vi.stubEnv("AGENT_MACHINES", "true");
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
  seen.length = 0;
  logged.mockReset();
  for (const method of ["error", "warn", "log", "info"] as const) vi.spyOn(console, method).mockImplementation(logged);
  e2b.accounts.clear();
  e2b.accounts.set("key-ours", new Map()).set("key-hers", new Map());
  Object.assign(e2b.state, { nextId: 0, calls: [], before: () => {} });
});
beforeEach(async () => {
  t = convexTest(schema, modules);
  mocks.convex = t;
  project = await newProject();
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("who may open a machine", () => {
  const nothingHappened = async () => { expect(await rows()).toEqual([]); expect(e2b.state.calls).toEqual([]); };

  it("refuses while the switch is off, which it is unless told", async () => {
    for (const value of ["", "false", "1"]) {
      vi.stubEnv("AGENT_MACHINES", value);
      expect((await open()).status).toBe(403);
    }
    await nothingHappened();
  });

  it("refuses another user, a visitor who isn't signed in, and another site", async () => {
    expect((await open({}, { userId: BOB })).status).toBe(404);
    expect((await open({}, { userId: null })).status).toBe(401);
    expect((await open({}, { origin: "https://elsewhere.test" })).status).toBe(403);
    await nothingHappened();
  });

  it("refuses a visitor of the project's share link, for every action", async () => {
    await open();
    const shareToken = "0123456789abcdef0123456789abcdef";
    await t.run((ctx) => ctx.db.patch("projects", project, { shareToken, shareEnabled: true, shareMode: "latest" }));
    for (const action of ["open", "close", "sign-out", "delete"]) {
      const as = (userId: string | null, projectId: string) => send({ action, command: "login", projectId }, { userId }).then(({ status }) => status);
      expect([await as(BOB, project), await as(null, project), await as(BOB, shareToken)]).toEqual([404, 401, 404]);
    }
    expect(onlyBox().state).toBe("running");
  });

  it("refuses a command or an action that isn't one of ours", async () => {
    expect((await open({ command: "bash" })).status).toBe(400);
    expect((await send({ action: "run" })).status).toBe(400);
    await nothingHappened();
  });

  it("limits how often", async () => {
    for (let i = 0; i < 10; i++) expect((await open()).status).toBe(200);
    expect((await open()).status).toBe(429);
  });
});

describe("a machine's life", () => {
  it("is made once, on our account, private to its user, and gives the browser an address and a ticket", async () => {
    const { status, body } = await open();
    expect(status).toBe(200);
    expect(body).toEqual({ url: expect.stringMatching(/^wss:\/\/700-box1\./), ticket: expect.stringMatching(/^[\w-]{43}$/) });
    const { opts, commands } = onlyBox();
    expect(opts).toMatchObject({
      secure: true, network: { allowPublicTraffic: true }, lifecycle: { onTimeout: "pause", autoResume: false }, timeoutMs: 600_000,
    });
    // Only as root, never as the user that runs the project's code, and the machine learns the ticket's hash alone.
    expect(commands.every((command) => command.startsWith("root: "))).toBe(true);
    expect(commands.join()).not.toContain(body.ticket);

    const again = await open();
    expect(again.body.ticket).not.toBe(body.ticket);
    expect(boxes().size).toBe(1);
  });

  it("can't be found the ways a preview is", async () => {
    await open();
    const { metadata } = onlyBox();
    expect(Object.keys(metadata).sort()).toEqual(["agentMachine", "machineOwner", "machineProject"]);
    for (const [tag, value] of [["userId", ALICE], ["projectId", project]]) expect(await getProvider("e2b").list({ metadata: { [tag]: value } })).toEqual([]);
  });

  it("keeps yes or no when the terminal closes, and pauses", async () => {
    await open();
    expect((await send({ action: "close" })).body).toEqual({ signedIn: false });
    await open();
    onlyBox().signedIn = true;
    expect((await send({ action: "close" })).body).toEqual({ signedIn: true });
    expect(onlyBox().state).toBe("paused");
    const [{ ownerId, projectId, provider, sandboxId, signedIn, ...times }] = await rows();
    expect({ ownerId, projectId, provider, sandboxId, signedIn }).toEqual({ ownerId: ALICE, projectId: project, provider: "e2b", sandboxId: "box1", signedIn: true });
    expect(Object.keys(times).sort()).toEqual(["_creationTime", "_id", "checkedAt", "deleteAt", "lastUsedAt"]);
    // One that sleeps isn't woken to ask.
    e2b.state.calls = [];
    expect((await send({ action: "close" })).body).toEqual({ signedIn: true });
    expect(e2b.state.calls).not.toContain("connect box1");
  });

  it("passes on nothing that Claude Code said, in an answer, a log or the database", async () => {
    await open();
    onlyBox().signedIn = true;
    await send({ action: "close" });
    e2b.state.before = (what) => { if (what.includes("auth logout")) throw new Error("alice@claude.example sk-ant-oat01-secret"); };
    expect((await send({ action: "sign-out" })).status).toBe(502);
    const everything = [...seen, inspect(logged.mock.calls, { depth: 9 }), JSON.stringify(await rows())].join();
    expect(everything).not.toMatch(/claude\.example|sk-ant|test-internal-key|key-ours/);
  });

  describe("is asked for the connectors of its Claude account", () => {
    const servers = (connectors: number, all: number) => `${JSON.stringify({ type: "servers", connectors, all })}\n{"type":"end","reason":"checked"}\n`;
    const check = (userId = ALICE) => checkConnectors({ internalKey, userId, projectId: project });
    beforeEach(async () => {
      await open();
      onlyBox().signedIn = true;
      await send({ action: "close" });
      expect(onlyBox().state).toBe("paused");
    });

    it("let in and then kept out, and sleeps again", async () => {
      e2b.state.runs = [servers(2, 2), servers(0, 0)];
      expect(await check()).toEqual({ letIn: { connectors: 2, all: 2 }, keptOut: { connectors: 0, all: 0 } });
      expect(onlyBox().state).toBe("paused");
    });

    it("without an answer: that is an error and never a zero, and it sleeps again", async () => {
      e2b.state.runs = [servers(2, 2), '{"type":"end","reason":"failed","isError":true}\n'];
      await expect(check()).rejects.toThrow("no list of servers");
      expect(onlyBox().state).toBe("paused");
    });

    it("only while signed in, and only by its user", async () => {
      onlyBox().signedIn = false;
      expect(await check()).toBeNull();
      await expect(check(BOB)).rejects.toThrow();
      expect(onlyBox().commands.join()).not.toContain("run.sh /");
    });
  });

  it("signs out and pauses, also with the switch off", async () => {
    await open();
    onlyBox().signedIn = true;
    await send({ action: "close" });
    vi.stubEnv("AGENT_MACHINES", "");
    expect((await send({ action: "sign-out" })).status).toBe(200);
    expect(onlyBox()).toMatchObject({ signedIn: false, state: "paused" });
    expect(onlyBox().commands.join()).toContain("rm -rf /home/agent");
    expect(await rows()).toMatchObject([{ signedIn: false }]);
  });

  it("doesn't call it signed out when that failed", async () => {
    await open();
    onlyBox().signedIn = true;
    await send({ action: "close" });
    e2b.state.before = (what) => { if (what.includes("rm -rf /home/agent")) throw new Error("no"); };
    expect((await send({ action: "sign-out" })).status).toBe(502);
    expect(await rows()).toMatchObject([{ signedIn: true }]);
  });

  it("is deleted with all that carries its tag, also with the switch off", async () => {
    await open();
    const box = onlyBox();
    boxes().set("lost", { ...box }).set("preview", { ...box, metadata: { projectId: project } });
    vi.stubEnv("AGENT_MACHINES", "");
    expect((await send({ action: "delete" })).body).toEqual({ deleted: true });
    expect([...boxes().keys()]).toEqual(["preview"]);
    expect(await rows()).toEqual([]);
  });

  it("stays out of use after a kill that failed, until the sweep's works", async () => {
    await open();
    e2b.state.before = (what) => { if (what === "kill") throw new Error("503"); };
    expect((await send({ action: "delete" })).body).toEqual({ deleted: false });
    expect(await t.withIdentity({ subject: ALICE }).query(api.agentMachines.list, {})).toEqual([]);
    expect((await open()).status).toBe(409);
    await sweepAgentMachines(internalKey);
    expect(await rows()).toHaveLength(1);
    e2b.state.before = () => {};
    await sweepAgentMachines(internalKey);
    expect(await rows()).toEqual([]);
    expect(boxes().size).toBe(0);
  });

  it("is not opened when it fails its own checks, and leaves nothing behind", async () => {
    e2b.state.before = (what) => { if (what.includes("setup.sh")) throw new Error("project code can read the login"); };
    expect(await open()).toEqual({ status: 502, body: { error: "Something went wrong with the machine. Try again." } });
    expect(boxes().size).toBe(0);
    expect(await rows()).toEqual([]);
  });

  it("is made again when the provider no longer has it", async () => {
    await open();
    boxes().clear();
    expect((await open()).status).toBe(200);
    expect([...boxes().keys()]).toEqual(["box2"]);
    expect(await rows()).toMatchObject([{ sandboxId: "box2" }]);
  });

  describe("deleted while its sandbox is still on the way, so that a search finds none", () => {
    const whileCreating = (work: () => Promise<unknown>) => {
      e2b.state.before = async (what) => {
        if (what !== "create") return;
        e2b.state.before = () => {};
        await work();
      };
    };
    const nothingLeft = async () => { expect(boxes().size).toBe(0); expect(await rows()).toEqual([]); };

    it("from a second tab", async () => {
      whileCreating(async () => {
        expect((await send({ action: "delete" })).body).toEqual({ deleted: false });
        // Not even the sweep takes the search for proof.
        await sweepAgentMachines(internalKey);
        expect(boxes().size).toBe(0);
        expect(await rows()).toHaveLength(1);
      });
      expect((await open()).status).toBe(409);
      expect(e2b.state.calls).toContain("kill box1");
      await nothingLeft();
    });

    it("with its project", async () => {
      whileCreating(() => t.withIdentity({ subject: ALICE }).mutation(api.projects.remove, { id: project }));
      expect((await open()).status).toBe(409);
      await nothingLeft();
    });

    it("with its project, and then the setup fails too: that is what is logged", async () => {
      whileCreating(async () => {
        await t.withIdentity({ subject: ALICE }).mutation(api.projects.remove, { id: project });
        e2b.state.before = (what) => { if (what.includes("setup.sh")) throw Object.assign(new Error("no"), { name: "SetupError" }); };
      });
      expect((await open()).status).toBe(502);
      expect(inspect(logged.mock.calls)).toContain("SetupError");
      expect(inspect(logged.mock.calls)).not.toContain("NOT_FOUND");
      await nothingLeft();
    });

    it("and its kill fails: the row stays for the sweep", async () => {
      whileCreating(async () => {
        await send({ action: "delete" });
        e2b.state.before = (what) => { if (what === "kill") throw new Error("503"); };
      });
      expect((await open()).status).toBe(409);
      expect(boxes().size).toBe(1);
      e2b.state.before = () => {};
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + MACHINE_START_MS + 1 });
      await sweepAgentMachines(internalKey);
      await nothingLeft();
    });
  });

  it("is looked for again when a create fails without saying whether it made one", async () => {
    e2b.state.before = (what) => { if (what === "create") throw new Error("500"); };
    expect((await open()).status).toBe(502);
    const [{ _id }] = await rows();
    // It turns up after all.
    boxes().set("late", { metadata: { agentMachine: _id }, state: "paused", commands: [], signedIn: false, opts: {} });
    e2b.state.before = () => {};
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + MACHINE_START_MS + 1 });
    await sweepAgentMachines(internalKey);
    expect(boxes().size).toBe(0);
    expect(await rows()).toEqual([]);
  });

  it("can be tried again at once when the provider refused to make it", async () => {
    e2b.state.before = (what) => { if (what === "create") throw new e2b.RateLimit("429"); };
    expect((await open()).status).toBe(502);
    e2b.state.before = () => {};
    expect((await open()).status).toBe(200);
  });

  it("isn't opened with another machine's id", async () => {
    await open();
    onlyBox().metadata.machineOwner = BOB;
    expect((await open()).status).toBe(502);
    expect(e2b.state.calls).not.toContain("connect box1");
  });

  it("has a limit per user, and one at a time per project", async () => {
    const both = await Promise.all([open(), open()]);
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    for (let i = 1; i < MAX_AGENT_MACHINES; i++) expect((await open({ projectId: await newProject() })).status).toBe(200);
    expect((await open({ projectId: await newProject() })).body.error).toContain("Delete one first");
    expect(boxes().size).toBe(MAX_AGENT_MACHINES);
  });
});

describe("the sweep", () => {
  it("leaves those in use, and deletes every one once the switch is off", async () => {
    await open();
    await sweepAgentMachines(internalKey);
    expect(boxes().size).toBe(1);
    vi.stubEnv("AGENT_MACHINES", "");
    await sweepAgentMachines(internalKey);
    expect(boxes().size).toBe(0);
    expect(await rows()).toEqual([]);
  });
});

describe("on the user's own account", () => {
  let connectionId: Id<"sandboxConnections">;
  beforeEach(async () => {
    connectionId = await t.mutation(api.sandboxConnections.create, {
      internalKey, userId: ALICE, provider: "e2b", label: "Mine", ...(await sealProviderKey("key-hers", "sandboxConnections")),
    });
    await t.run(async (ctx) => {
      await ctx.db.patch("sandboxConnections", connectionId, { template: { name: "n", templateId: "tpl", buildId: "build1", recipeVersion: 1 } });
      await ctx.db.patch("projects", project, { sandboxChoice: connectionId });
    });
  });

  it("lives there from start to end, and never on ours", async () => {
    expect((await open()).status).toBe(200);
    onlyBox("key-hers").signedIn = true;
    expect((await send({ action: "close" })).body).toEqual({ signedIn: true });
    expect((await open()).status).toBe(200);
    expect((await send({ action: "delete" })).body).toEqual({ deleted: true });
    expect(boxes("key-hers").size).toBe(0);
    expect(e2b.state.nextId).toBe(1);
  });

  it("isn't opened once the account was disconnected, nor replaced with one on ours", async () => {
    await open();
    await t.mutation(api.sandboxConnections.beginRemoval, { internalKey, userId: ALICE, connectionId });
    expect((await open()).body.error).toContain("account was removed");
    expect(e2b.state.nextId).toBe(1);
  });
});
