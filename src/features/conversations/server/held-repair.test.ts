import { openai } from "@inngest/agent-kit";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BUILD_VERIFIED } from "@/features/conversations/agent-steps";
import type { Sandbox } from "@/features/sandbox-preview/server/provider/types";

import type { Id } from "../../../../convex/_generated/dataModel";
import { type HeldFiles, heldChanges, heldRepairTools } from "./held-repair";
import { type RepairEvent, type VerifyAndFixOptions, verifyAndFix } from "./sandbox-repair";

/** `hold` (#350): the project gets a repair only after its check passed. The chat's own tools must not run. */

const mocks = vi.hoisted(() => ({ rows: [] as object[], apply: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({
  convex: {
    query: vi.fn(async (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref) === "system:getEnvVarsForSandbox" ? [] : mocks.rows)),
    mutation: vi.fn(async (ref: Parameters<typeof getFunctionName>[0], args: object) => {
      if (getFunctionName(ref) !== "system:applyHeldRepair") throw new Error(`The project was written to: ${getFunctionName(ref)}`);
      return mocks.apply(args);
    }),
  },
}));
// The build fails while a file says BROKEN.
vi.mock("@/features/conversations/inngest/tools/check-build", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../inngest/tools/check-build")>()),
  checkProjectBuild: async ({ files }: { files: Array<{ path: string; content: string }> }) => {
    const broken = files.find(({ content }) => content.includes("BROKEN"));
    return broken ? `Error: Build failed\n${broken.path}(1,1): error TS2322: wrong` : BUILD_VERIFIED;
  },
}));

const DIR = "/app";
const START = { "src/App.tsx": "export const a = 1; // BROKEN\n", "src/old.ts": "export const old = 1; // BROKEN\n" };
let fs: Map<string, string>;

const sandbox = {
  run: async (command: string) => {
    if (command.startsWith("find ")) {
      return { exitCode: 0, stderr: "", stdout: [...fs].map(([path, content]) => `${content.length} ${path.slice(DIR.length + 1)}`).join("\n") };
    }
    const [, test, path] = /^(test -e|rm -rf --) '([^']*)'/.exec(command)!;
    if (test === "test -e") return { exitCode: fs.has(path) ? 0 : 1, stdout: "", stderr: "" };
    fs.delete(path);
    return { exitCode: 0, stdout: "", stderr: "" };
  },
  readFile: async (path: string, format: string) => (format === "bytes" ? new TextEncoder().encode(fs.get(path)) : fs.get(path)),
  writeFiles: async (files: Array<{ path: string; data: string }>) => files.forEach(({ path, data }) => fs.set(path, data)),
} as unknown as Sandbox;

const call = (name: string, args: object) => ({
  choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: name, type: "function", function: { name, arguments: JSON.stringify(args) } }] } }],
});
const done = { choices: [{ finish_reason: "stop", message: { role: "assistant", content: "Done." } }] };
const edit = (oldText: string, newText: string) => call("editFile", { path: "src/App.tsx", edits: [{ oldText, newText }] });
const removeOld = call("deleteFiles", { paths: ["src/old.ts"] });

let requests: string[];
const run = async (replies: object[], options: Partial<VerifyAndFixOptions> = {}) => {
  const left = [...replies];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, { body }: { body: string }) => {
    requests.push(body);
    return new Response(JSON.stringify(left.shift() ?? done));
  }));
  const events: RepairEvent[] = [];
  const result = await verifyAndFix({
    sandbox, dir: DIR, projectId: "p1" as Id<"projects">, internalKey: "ik", runId: "run", secrets: [], hold: true,
    model: openai({ model: "stub", apiKey: "test", baseUrl: "http://model.test/v1/" }),
    onEvent: (event) => void events.push(event),
    ...options,
  });
  return { result, events, changed: events.flatMap(({ filesChanged = [] }) => filesChanged) };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  requests = [];
  fs = new Map(Object.entries(START).map(([path, content]) => [`${DIR}/${path}`, content]));
  mocks.rows = Object.keys(START).map((path, index) => ({ _id: `f${index}`, name: path, type: "file" }));
  mocks.apply.mockResolvedValue(null);
});

describe("a held repair", () => {
  it("goes into the project once, with all its tries, after the check passed", async () => {
    const { result, events, changed } = await run([edit(" // BROKEN", ""), done, removeOld, done]);
    expect(result).toMatchObject({ ok: true, attempts: 2, filesChanged: ["src/App.tsx", "src/old.ts"] });
    expect(result).not.toHaveProperty("held");
    expect(mocks.apply).toHaveBeenCalledExactlyOnceWith({
      internalKey: "ik", projectId: "p1", messageId: undefined,
      changes: [
        { path: "src/App.tsx", base: START["src/App.tsx"], content: "export const a = 1;\n" },
        { path: "src/old.ts", base: START["src/old.ts"], content: null },
      ],
    });
    // The run's diff lists the files once, and before the row that says "verified".
    expect(changed).toEqual(["src/App.tsx", "src/old.ts"]);
    expect(events.at(-1)).toMatchObject({ phase: "verify", status: "done" });
  });

  it("leaves the project alone and names what was tried when no try passed", async () => {
    const { result, changed } = await run([edit(" // BROKEN", ""), done], { maxAttempts: 1 });
    expect(result).toMatchObject({ ok: false, status: "failed", filesChanged: [], held: { paths: ["src/App.tsx"] } });
    expect(result.errors).toMatchObject([{ file: "src/old.ts" }]);
    expect(changed).toEqual([]);
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("is left out when the user changed one of its files, or it can't be saved", async () => {
    const fix = [edit(" // BROKEN", ""), removeOld, done];
    mocks.apply.mockResolvedValueOnce("src/App.tsx");
    const { result, events, changed } = await run(fix);
    expect(result).toMatchObject({
      ok: false, status: "unverified", filesChanged: [], held: { paths: ["src/App.tsx", "src/old.ts"], changedMeanwhile: "src/App.tsx" },
    });
    expect(changed).toEqual([]);
    expect(events.filter(({ phase, status }) => phase === "verify" && status === "done")).toEqual([]);

    fs = new Map(Object.entries(START).map(([path, content]) => [`${DIR}/${path}`, content]));
    mocks.apply.mockRejectedValueOnce(new Error("offline"));
    const failed = (await run(fix)).result;
    expect(failed).toMatchObject({ status: "unverified", filesChanged: [], held: { paths: ["src/App.tsx", "src/old.ts"] } });
    expect(failed.held).not.toHaveProperty("changedMeanwhile");
  });

  it("reads its own changes back, and refuses secret, locked and missing files", async () => {
    mocks.rows = [...mocks.rows, { _id: "f9", name: "src/kept.ts", type: "file", locked: true }];
    const { result } = await run([
      edit("a = 1", "a = 2"),
      call("readFiles", { paths: ["src/App.tsx", ".env", "src/none.ts"] }),
      call("writeFiles", { files: [{ path: "src/new.ts", content: "x" }, { path: ".env", content: "KEY=1" }] }),
      call("writeFiles", { files: [{ path: "src/kept.ts", content: "x" }] }),
      call("deleteFiles", { paths: ["src/none.ts"] }),
      done,
    ], { maxAttempts: 1 });
    expect(result.held).toEqual({ paths: ["src/App.tsx"] });
    const seen = requests.at(-1)!;
    expect(seen).toContain("a = 2; // BROKEN");
    expect(seen).toContain(`can't be read here`);
    expect(seen).toContain("No files written.");
    expect(seen).toContain("is locked by the user");
    expect(seen).toContain("Nothing was deleted.");
  });

  it("takes its changes from the saved step results on a replay, not from the sandbox", async () => {
    const saved = new Map<string, unknown>();
    const step = { run: async (id: string, fn: () => Promise<unknown>) => {
      if (!saved.has(id)) saved.set(id, JSON.parse(JSON.stringify(await fn())));
      return saved.get(id);
    } };
    const replay = async () => {
      const held: HeldFiles = new Map();
      const written: string[] = [];
      const tools = heldRepairTools({
        projectId: "p1" as Id<"projects">, internalKey: "ik", name: "run:main:repair:1", connect: async () => sandbox, dir: DIR, held, written, mayTouch: () => true,
      });
      await tools.find(({ name }) => name === "editFile")!.handler(
        { path: "src/App.tsx", edits: [{ oldText: " // BROKEN", newText: "" }] }, { step } as never,
      );
      return { changes: heldChanges(held), written };
    };
    const first = await replay();
    expect(first).toEqual({
      changes: [{ path: "src/App.tsx", base: START["src/App.tsx"], content: "export const a = 1;\n" }], written: ["src/App.tsx"],
    });
    fs.set(`${DIR}/src/App.tsx`, "changed by an install script // BROKEN");
    expect(await replay()).toEqual(first);
    expect([...saved.keys()]).toEqual(["run:main:repair:1:held-editFile"]);
  });
});
