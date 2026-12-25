import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), create: vi.fn(), resolveEnv: vi.fn(), hasPool: true }));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/features/sandbox-preview/server/provider/registry", async (original) => ({
  ...(await original<object>()),
  getSandboxPool: () => (mocks.hasPool ? { providers: [], create: mocks.create } : null),
}));
vi.mock("@/features/integrations/server/env/resolve-env", async (original) => ({
  ...(await original<object>()),
  resolveProjectEnv: mocks.resolveEnv,
}));

import { DEV_COMMAND_ENV } from "@/features/sandbox-preview/server/dev-server";
import { DEFAULT_INSTALL_COMMAND } from "@/features/sandbox-preview/server/project-sandbox";
import { type RunOptions, type RunResult, SandboxTimeoutError } from "@/features/sandbox-preview/server/provider/types";
import { appError } from "../../../../../convex/errors";
import { MAX_SETUP_TRIES } from "../constants";
import { createTrySetupTool } from "./try-setup";

const SECRET = "synthetic-secret-value-0123456789";
let rows: { _id: string; type: string; name: string; content?: string }[];
let envVars: unknown[];

/** A sandbox whose app prints `prints` and has `openPort` open; a command in `answers` gets that answer. */
const sandboxWith = ({ openPort, prints = "", answers = {} }: {
  openPort?: number; prints?: string; answers?: Record<string, Partial<RunResult> | Error>;
}) => {
  const commands: string[] = [];
  const sandbox = {
    provider: "e2b" as const, id: "sbx", commands,
    run: vi.fn(async (command: string) => {
      const probed = /connect\(\{host:"localhost",port:(\d+)\}/.exec(command)?.[1];
      if (probed) return { exitCode: 0, stdout: Number(probed) === openPort ? "open\n" : "", stderr: "" };
      commands.push(command);
      const answer = answers[command];
      if (answer instanceof Error) throw answer;
      return { exitCode: 0, stdout: "", stderr: "", ...answer };
    }),
    start: vi.fn(async (_command: string, opts?: RunOptions) => {
      commands.push(`start: ${opts?.envs?.[DEV_COMMAND_ENV]}`);
      opts?.onStderr?.(prints);
      return { pid: 9 };
    }),
    writeFiles: vi.fn(async () => {}),
    listCommands: vi.fn(async () => []),
    kill: vi.fn(async () => {}),
  };
  mocks.create.mockResolvedValue(sandbox);
  return sandbox;
};

const newTool = () => createTrySetupTool({ projectId: "p1" as never, internalKey: "k" });
const call = async (tool: ReturnType<typeof newTool>, params: object) => {
  const step = { run: async (_name: string, fn: () => Promise<string>) => fn() };
  const result = tool.handler(params as never, { step } as never);
  await vi.runAllTimersAsync();
  return (await result) as string;
};
const GOOD = { install: "pnpm install", start: "pnpm dev", port: 5000 };
const saves = () => mocks.mutation.mock.calls;

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.hasPool = true;
  envVars = [];
  rows = [
    { _id: "1", type: "file", name: "package.json", content: "{}" },
    { _id: "2", type: "file", name: ".env.local", content: `KEY=${SECRET}` },
  ];
  mocks.query.mockImplementation(async (ref) => {
    const name = getFunctionName(ref);
    return name === "files:getBuildFiles" ? rows : name === "system:getEnvVarsForSandbox" ? envVars : { _id: "p1" };
  });
  mocks.mutation.mockResolvedValue("saved");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("trySetup", () => {
  it("saves the setup once install, start and build worked, and kills the sandbox", async () => {
    const sandbox = sandboxWith({ openPort: 5000 });
    const result = await call(newTool(), { ...GOOD, build: "pnpm build" });

    expect(result).toContain("port 5000 answered. They are saved");
    const ours = sandbox.commands.filter((command) => /pnpm/.test(command));
    // As written: no host flag is added.
    expect(ours).toEqual(["pnpm install", "start: pnpm dev", "pnpm build"]);
    expect(saves()).toHaveLength(1);
    expect(getFunctionName(saves()[0][0])).toBe("projectSetup:saveTested");
    expect(saves()[0][1]).toEqual({
      internalKey: "k", projectId: "p1",
      setup: { installCommand: "pnpm install", devCommand: "pnpm dev", buildCommand: "pnpm build", port: 5000 },
    });
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });

  it("finds the port the app prints, without saving a guess", async () => {
    sandboxWith({ openPort: 7777, prints: "listening on http://localhost:7777/" });
    expect(await call(newTool(), { install: "", start: "node server.js" })).toContain("port 7777 answered");
    expect(saves()[0][1].setup).toEqual({ devCommand: "node server.js" });
  });

  it("installs with npm by default, and not at all without a package.json", async () => {
    let sandbox = sandboxWith({ openPort: 8000 });
    await call(newTool(), { install: "", start: "x" });
    expect(sandbox.commands).toContain(DEFAULT_INSTALL_COMMAND);
    rows = [{ _id: "1", type: "file", name: "app.py", content: "" }];
    sandbox = sandboxWith({ openPort: 8000 });
    await call(newTool(), { install: "", start: "x" });
    expect(sandbox.commands).toEqual(["start: x"]);
  });

  it.each<[string, Parameters<typeof sandboxWith>[0], string]>([
    ["the install fails", { answers: { "pnpm install": { exitCode: 1, stderr: "ERR_PNPM_OUTDATED_LOCKFILE" } } }, "ERR_PNPM_OUTDATED_LOCKFILE"],
    ["no port opens", { prints: "Error: boom" }, "Error: boom"],
    ["another port than the given one opens", { openPort: 3000, prints: "http://localhost:3000" }, "did not open port 5000"],
    ["the build fails", { openPort: 5000, answers: { "pnpm build": { exitCode: 2, stderr: "bad build" } } }, "bad build"],
    ["a command never ends", { answers: { "pnpm install": new SandboxTimeoutError("pnpm install timed out") } }, "did not finish"],
    ["the sandbox breaks", { answers: { "pnpm install": new Error("provider text") } }, "not an error in the project"],
  ])("saves nothing and kills the sandbox when %s", async (_case, behaviour, message) => {
    const sandbox = sandboxWith(behaviour);
    const result = await call(newTool(), { ...GOOD, build: "pnpm build" });
    expect(result).toMatch(/^Error: Nothing was saved/);
    expect(result).toContain(message);
    expect(result).not.toContain("provider text");
    expect(saves()).toEqual([]);
    expect(sandbox.kill).toHaveBeenCalledOnce();
  });

  it("gives the sandbox no secret, and hides one from the output", async () => {
    envVars = [{ key: "KEY" }];
    mocks.resolveEnv.mockResolvedValue({ publicEntries: [], secretEntries: [{ key: "KEY", value: SECRET }], failedKeys: [] });
    const sandbox = sandboxWith({ prints: `using ${SECRET}` });
    const result = await call(newTool(), GOOD);
    expect(result).toContain("using [redacted]");
    expect(result).not.toContain(SECRET);
    expect(JSON.stringify([sandbox.writeFiles.mock.calls, sandbox.start.mock.calls, sandbox.run.mock.calls])).not.toContain(SECRET);
  });

  it("caps a long result", async () => {
    sandboxWith({ prints: "y".repeat(50_000) });
    expect((await call(newTool(), GOOD)).length).toBeLessThanOrEqual(8_000);
  });

  it("asks the agent to suggest it when the user set the commands by hand", async () => {
    mocks.mutation.mockResolvedValue("set_by_user");
    sandboxWith({ openPort: 5000 });
    expect(await call(newTool(), GOOD)).toContain("not saved, because the user set");
  });

  it("says so when the save is refused", async () => {
    mocks.mutation.mockRejectedValue(appError("INVALID_ARGUMENT", "A command can't hold a key or password"));
    sandboxWith({ openPort: 5000 });
    expect(await call(newTool(), GOOD)).toMatch(/^Error: The commands work, but were not saved: A command can't hold/);
  });

  it("stops after its tries, not counting calls it refused outright", async () => {
    const tool = newTool();
    sandboxWith({ answers: { "pnpm install": { exitCode: 1 } } });
    expect(await call(tool, { ...GOOD, port: 4000 })).toContain("Port 4000");
    expect(await call(tool, { ...GOOD, start: " " })).toContain("start command is missing");
    expect(await call(tool, { install: 1 })).toMatch(/^Error/);
    expect(mocks.create).not.toHaveBeenCalled();
    for (let left = MAX_SETUP_TRIES - 1; left >= 0; left--) {
      expect(await call(tool, GOOD)).toContain(`Tries left in this run: ${left}.`);
    }
    expect(await call(tool, GOOD)).toContain("Stop trying");
    expect(mocks.create).toHaveBeenCalledTimes(MAX_SETUP_TRIES);
  });

  it("says when there is no sandbox to try in", async () => {
    mocks.hasPool = false;
    expect(await call(newTool(), GOOD)).toContain("No sandbox is configured");
  });
});
