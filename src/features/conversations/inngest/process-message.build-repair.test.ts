/**
 * The repair after the run in a real `processMessage` run: changes that end
 * on a failed check (or none) are checked and repaired in a new sandbox
 * before the run completes, metered like the run's own inferences.
 */

import { getFunctionName } from "convex/server";
import { type Mock, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  entitlement: vi.fn(),
  reply: vi.fn(),
  catalog: vi.fn(),
  createSandbox: vi.fn(),
  connectSandbox: vi.fn(),
  killSandbox: vi.fn(),
  listSandboxes: vi.fn(),
  verifyAndFix: vi.fn(),
}));

vi.mock("e2b", async (importOriginal) => ({
  ...(await importOriginal<typeof import("e2b")>()),
  Sandbox: {
    create: mocks.createSandbox,
    connect: mocks.connectSandbox,
    kill: mocks.killSandbox,
    list: mocks.listSandboxes,
  },
}));

vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query, mocks.catalog), mutation: withEntitlement(mocks.mutation, undefined, mocks.entitlement, mocks.reply) } };
});

vi.mock("@/features/conversations/server/sandbox-repair", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/sandbox-repair")>()),
  verifyAndFix: mocks.verifyAndFix,
}));

import { BOT_ADMISSION, PRICED_CATALOG } from "@/features/ai-providers/server/active-platform.mock";
import { createAgent } from "@inngest/agent-kit";

import { PLATFORM_UNAVAILABLE_MESSAGE } from "@/features/billing/credits";
import type { RepairEvent, RepairResult, VerifyAndFixOptions } from "../server/sandbox-repair";
import { DEFAULT_INSTALL_COMMAND, WORK_DIR } from "@/features/sandbox-preview/server/project-sandbox";
import { BUILD_FAILED_NOTE, BUILD_NOT_BUILT_NOTE, BUILD_REPAIRED_NOTE, BUILD_UNVERIFIED_NOTE } from "./build-check-gate";
import { MAX_SERVER_REPAIRS } from "./build-repair";
import { drive, text, toolCall } from "./process-message.driver";
import { stopRepairSandboxes } from "./stop-repair-sandboxes";

type Row = { _id: string; name: string; type: "file"; content: string };
let projectFiles: Row[];

const QUERIES: Record<string, () => unknown> = {
  "system:getConversationById": () => ({ title: "Existing chat" }),
  "system:getRecentMessages": () => [],
  "system:getProjectById": () => ({ ownerId: "user_1" }),
  "system:getProjectMcpConnections": () => [],
  "system:getProjectFiles": () => projectFiles,
  "files:getBuildFiles": () => projectFiles,
  "system:getEnvVarsForSandbox": () => [],
  "system:getProjectSkills": () => [],
};

const VITE_FILES: Row[] = [
  { _id: "v1", name: "package.json", type: "file", content: "{}" },
  { _id: "v2", name: "vite.config.ts", type: "file", content: "export default {};\n" },
  { _id: "v3", name: "tsconfig.app.json", type: "file", content: "{}" },
];

const write = (name: string, content = "export const x = 1;\n") =>
  toolCall("createFiles", { parentId: "", files: [{ name, content }] });
const NOTES = "**Notes:** main.ts still has a missing import.";
const SUMMARY = "**What was built:** a script.";

/** Ends on a failed check: each fix turn's static check fails on a new missing import. */
const FAILED_RUN = [
  ...["lost", "gone", "absent"].flatMap((name) => [
    { data: write("main.ts", `import { start } from "./${name}";\nstart();\n`) },
    { data: toolCall("checkBuild") },
    { data: text(NOTES) },
  ]),
];

/** Ends with no check after its writes: every forced check turn writes instead. */
const UNCHECKED_RUN = ["a.ts", "b.ts", "c.ts", "d.ts"].flatMap((name) => [
  { data: write(name) },
  { data: text(SUMMARY) },
]);

const mutationArgs = (name: string) =>
  mocks.mutation.mock.calls
    .filter(([ref]) => getFunctionName(ref) === name)
    .map(([, args]) => args as Record<string, unknown>);

const recordedSteps = () =>
  mutationArgs("system:upsertMessageSteps").flatMap(
    (args) => (args as { steps: Array<Record<string, unknown>> }).steps,
  );

/** The sandbox the repair provisions: files written to it are kept, by absolute path. */
const fakeSandbox = (run: Mock = vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" }))) => {
  const fs = new Map<string, string>();
  return {
    fs,
    sandboxId: "sbx_repair",
    files: {
      makeDir: vi.fn(async () => true),
      write: vi.fn(async (entries: Array<{ path: string; data: string }>) => {
        for (const { path, data } of entries) fs.set(path, data);
      }),
      read: vi.fn(async (path: string) => new TextEncoder().encode(fs.get(path) ?? "")),
    },
    commands: { run },
    kill: vi.fn(async () => {}),
  };
};

/** A verifyAndFix that reports one failed check, a repair (with its model usage) and `result`. */
const scriptedRepair = (result: RepairResult) => async (options: VerifyAndFixOptions) => {
  const event = (e: Omit<RepairEvent, "id">) => options.onEvent?.({ id: `${options.runId}:main:${e.phase}:${e.attempt}`, ...e });
  await event({ phase: "verify", attempt: 1, status: "error", errors: [{ file: "main.ts", line: 1, message: "error TS2307: Cannot find module './absent'", kind: "type" }] });
  await event({ phase: "repair", attempt: 1, status: "running" });
  await options.onResponse?.(JSON.stringify({ usage: { prompt_tokens: 500, completion_tokens: 50 } }), false);
  await event({ phase: "repair", attempt: 1, status: "done", filesChanged: result.filesChanged });
  await event({ phase: "verify", attempt: 2, status: result.ok ? "done" : "error", errors: result.errors });
  return result;
};

/** The run is a bot's that has every tool the repair uses. */
const asBot = (isRunning: () => boolean) => {
  const bot: Record<string, () => unknown> = {
    "system:getConversationById": () => ({ title: "Tidy", botId: "bot1" }),
    "botPolicy:getForRun": () => ({
      allowed: true,
      policy: {
        name: "Tidy", instructions: "Tidy up", skillKeys: [], connectionIds: [],
        toolNames: ["readFiles", "writeFiles", "editFile", "deleteFiles", "createFiles"],
        reservedCredits: 5,
      },
    }),
  };
  mocks.query.mockImplementation(async (ref) => (bot[getFunctionName(ref)] ?? QUERIES[getFunctionName(ref)])?.());
  mocks.catalog.mockReturnValue(PRICED_CATALOG);
  const write = mocks.mutation.getMockImplementation()!;
  mocks.mutation.mockImplementation(async (ref, args) =>
    getFunctionName(ref) === "botRuns:admitModelCall" ? isRunning()
      : getFunctionName(ref) === "credits:claimExecution" ? BOT_ADMISSION : write(ref, args));
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.reply.mockReturnValue({ status: "processing" });
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "ik");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-platform");
  vi.stubEnv("E2B_API_KEY", "e2b_key");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  projectFiles = VITE_FILES.map((file) => ({ ...file }));
  mocks.query.mockImplementation(async (ref) => QUERIES[getFunctionName(ref)]?.());
  mocks.mutation.mockImplementation(async (ref, args) => {
    if (getFunctionName(ref) !== "system:createFiles") return null;
    const { files } = args as { files: Array<{ name: string; content: string }> };
    const written = new Set(files.map(({ name }) => name));
    projectFiles = [
      ...projectFiles.filter(({ name }) => !written.has(name)),
      ...files.map(({ name, content }) => ({ _id: `f_${name}`, name, type: "file" as const, content })),
    ];
    return files.map(({ name }) => ({ name, fileId: `f_${name}` }));
  });
  const sandbox = fakeSandbox();
  mocks.createSandbox.mockResolvedValue(sandbox);
  mocks.connectSandbox.mockResolvedValue(sandbox);
  mocks.killSandbox.mockResolvedValue(true);
  // The repair sandbox, found by its run's metadata.
  mocks.listSandboxes.mockReturnValue({ nextItems: async () => [{ sandboxId: "sbx_repair" }] });
});

describe("processMessage repair after the run", () => {
  it("repairs a run that ended on a failed check on the utility model, then the run's, metered, and ends verified", async () => {
    mocks.verifyAndFix.mockImplementation(
      scriptedRepair({ ok: true, status: "verified", errors: [], filesChanged: ["main.ts"], attempts: 1 }),
    );

    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);

    expect(outcome.finalType).toBe("function-resolved");
    const [options] = mocks.verifyAndFix.mock.calls.at(-1) as [VerifyAndFixOptions];
    expect(options).toMatchObject({
      projectId: "p1",
      internalKey: "ik",
      runId: "run-under-test",
      // Its sandbox gets project files only, so there is no value to redact.
      secrets: [],
      // The utility model's repairs first; the run's own model takes over after them.
      maxAttempts: MAX_SERVER_REPAIRS + 1,
      model: { options: { model: "anthropic/claude-haiku-5.5" } },
      fallback: { model: { options: { model: "x-ai/grok-4.7" } }, after: MAX_SERVER_REPAIRS },
    });

    // A new sandbox with the project, its npm cache warmed, then stopped.
    expect(mocks.createSandbox).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ apiKey: "e2b_key", metadata: { projectId: "p1", runId: "run-under-test", purpose: "build-repair" } }),
    );
    const sandbox = await mocks.createSandbox.mock.results[0].value;
    expect([...sandbox.fs.keys()]).toContain(`${WORK_DIR}/main.ts`);
    expect(sandbox.commands.run).toHaveBeenCalledWith(
      DEFAULT_INSTALL_COMMAND,
      expect.objectContaining({ cwd: WORK_DIR, timeoutMs: 240_000 }),
    );
    expect(mocks.listSandboxes).toHaveBeenCalledWith({
      apiKey: "e2b_key",
      query: { metadata: { purpose: "build-repair", runId: "run-under-test" }, state: ["running"] },
    });
    expect(mocks.killSandbox).toHaveBeenCalledWith("sbx_repair", { apiKey: "e2b_key" });

    // The repair's model usage goes through the run's own records.
    expect(mutationArgs("credits:recordRunUsage").at(-1)).toMatchObject({
      source: "platform",
      inputTokens: 500,
      outputTokens: 50,
    });

    // The trail: checks as checkBuild rows, the repair's note and its writes.
    const steps = recordedSteps();
    expect(steps.filter((step) => String(step.id).startsWith("run-under-test:main:"))).toEqual([
      expect.objectContaining({ tool: "checkBuild", status: "error", error: expect.stringContaining("main.ts: error TS2307") }),
      expect.objectContaining({ kind: "thinking", text: expect.stringContaining("(attempt 1)") }),
      expect.objectContaining({ tool: "editFile", targets: ["main.ts"], status: "done" }),
      expect.objectContaining({ tool: "checkBuild", status: "done", text: "Build verified" }),
    ]);

    const update = mutationArgs("system:updateMessageContent").at(-1);
    expect(update).toMatchObject({ content: `${NOTES}\n\n${BUILD_REPAIRED_NOTE}` });
    expect(update).not.toHaveProperty("outcome");
    expect(mutationArgs("projects:completeFirstBuild")).toHaveLength(1);
  });

  it("makes no repair call once the account is on hold, and says why", async () => {
    mocks.verifyAndFix.mockImplementation(async ({ model, signal }: VerifyAndFixOptions) => {
      mocks.entitlement.mockReturnValue({ plan: "pro", platformAllowed: false, reason: "on_hold", creditsLeft: 0, dayLeft: null });
      await expect(createAgent({ name: "repair", system: "Fix it.", model }).run("Fix it.")).rejects.toThrow(PLATFORM_UNAVAILABLE_MESSAGE);
      expect(signal?.aborted).toBe(true);
      // Files changed and not checked again: "not verified", but the refusal is why.
      return { ok: false, status: "unverified", errors: [], filesChanged: ["main.ts"], attempts: 1, reason: "Cancelled" };
    });

    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);

    expect(outcome.finalType).toBe("function-resolved");
    expect(outcome.inferenceBodies).toHaveLength(FAILED_RUN.length);
    expect(mutationArgs("system:updateMessageContent").at(-1)).toMatchObject({
      content: `${NOTES}\n\n${PLATFORM_UNAVAILABLE_MESSAGE}\n\n${BUILD_UNVERIFIED_NOTE}`,
      outcome: "error",
      ending: "account",
    });
    expect(mutationArgs("system:updateMessageContent").at(-1)).not.toHaveProperty("buildUnchecked");
  });

  it("prices a repair call the user could stop at the model that makes it", async () => {
    // The utility model costs more here, so its price would overcharge the run's own.
    const utility = { ...PRICED_CATALOG.models[0], id: "utility", providerModelId: "utility", pricing: { mode: "blended", usdPerMTok: 2 } };
    mocks.catalog.mockReturnValue({ ...PRICED_CATALOG, models: [...PRICED_CATALOG.models, utility], utilityModelId: "utility" });
    mocks.verifyAndFix.mockImplementation(async ({ model, fallback }: VerifyAndFixOptions) => {
      for (const used of [model, fallback!.model]) {
        await createAgent({ name: "repair", system: "Fix it.", model: used! }).run("Fix it.");
      }
      return { ok: false, status: "unverified", errors: [], filesChanged: [], attempts: 1, reason: "Cancelled" };
    });
    await drive({ modelId: "x-ai/grok-4.7" }, [...FAILED_RUN, { data: text("Fixed.") }, { data: text("Fixed.") }]);

    const prices = mocks.reply.mock.calls.map(([args]) => (args as { call?: { outputUsdPerMTok: number } }).call?.outputUsdPerMTok);
    expect(prices.filter((price, i) => price !== prices[i - 1])).toEqual([1, 2, 1]);
  });

  it("makes no repair call and writes nothing once the reply was ended during the repair", async () => {
    mocks.verifyAndFix.mockImplementation(async ({ model, signal }: VerifyAndFixOptions) => {
      mocks.reply.mockReturnValue({ status: "completed" });
      await expect(createAgent({ name: "repair", system: "Fix it.", model }).run("Fix it.")).rejects.toThrow("already ended");
      expect(signal?.aborted).toBe(true);
      return { ok: false, status: "unverified", errors: [], filesChanged: [], attempts: 1, reason: "Cancelled" };
    });

    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);

    expect(outcome).toMatchObject({ finalType: "function-resolved", data: { success: false } });
    expect(outcome.inferenceBodies).toHaveLength(FAILED_RUN.length);
    expect(mutationArgs("system:updateMessageContent")).toEqual([]);
  });

  it("doesn't let a bot's verified run end the user's first build", async () => {
    asBot(() => true);
    mocks.verifyAndFix.mockImplementation(
      scriptedRepair({ ok: true, status: "verified", errors: [], filesChanged: ["main.ts"], attempts: 1 }),
    );
    await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);

    const update = mutationArgs("system:updateMessageContent").at(-1);
    expect(update).toMatchObject({ content: `${NOTES}\n\n${BUILD_REPAIRED_NOTE}` });
    expect(update).not.toHaveProperty("firstBuild");
    expect(mutationArgs("projects:completeFirstBuild")).toEqual([]);
  });

  it("counts a bot's build as failed only when it really failed, not when it couldn't be checked", async () => {
    asBot(() => true);
    const repaired = (status: "failed" | "unverified") => scriptedRepair({
      ok: false, status, errors: [], filesChanged: ["main.ts"], attempts: 1, reason: "Not verified",
    });
    mocks.verifyAndFix.mockImplementation(repaired("failed"));
    await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);
    expect(mutationArgs("system:updateMessageContent").at(-1)).toMatchObject({
      content: `${NOTES}\n\n${BUILD_FAILED_NOTE}`, outcome: "error", ending: "build_failed",
    });

    mocks.verifyAndFix.mockImplementation(repaired("unverified"));
    await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);
    const update = mutationArgs("system:updateMessageContent").at(-1);
    expect(update).toMatchObject({ content: `${NOTES}\n\n${BUILD_UNVERIFIED_NOTE}` });
    expect(update).not.toHaveProperty("outcome");
  });

  it("says that a limit ended a bot's run whose last build check failed", async () => {
    asBot(() => true);
    const last = { data: { ...text(NOTES), usage: { prompt_tokens: 50_000, completion_tokens: 0 } } };
    await drive({ modelId: "x-ai/grok-4.7" }, [...FAILED_RUN.slice(0, -1), last]);
    expect(mocks.verifyAndFix).not.toHaveBeenCalled();
    const update = mutationArgs("system:updateMessageContent").at(-1);
    expect(update).toMatchObject({ content: expect.stringContaining("limit per run (credits: 5)"), stoppedByLimit: true });
    expect(update!.content).toContain(BUILD_FAILED_NOTE);
  });

  it("completes a bot's run in a project the check cannot build", async () => {
    asBot(() => true);
    projectFiles = [];
    await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: write("main.ts", "console.log(1);\n") }, { data: toolCall("checkBuild") }, { data: text(SUMMARY) },
    ]);
    const update = mutationArgs("system:updateMessageContent").at(-1);
    expect(update).toMatchObject({ content: `${SUMMARY}\n\n${BUILD_NOT_BUILT_NOTE}` });
    expect(update).not.toHaveProperty("outcome");
  });

  it("makes no repair call for a bot whose run was stopped", async () => {
    let running = true;
    asBot(() => running);
    mocks.verifyAndFix.mockImplementation(async ({ model, signal }: VerifyAndFixOptions) => {
      running = false;
      await expect(createAgent({ name: "repair", system: "Fix it.", model }).run("Fix it.")).rejects.toThrow("This run was stopped.");
      expect(signal?.aborted).toBe(true);
      return { ok: false, status: "unverified", errors: [], filesChanged: [], attempts: 1, reason: "Cancelled" };
    });

    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);
    expect(mocks.verifyAndFix).toHaveBeenCalled();
    expect(outcome.inferenceBodies).toHaveLength(FAILED_RUN.length);
  });

  it("makes the same E2B calls as before in the default env (E2B only, no fallbacks)", async () => {
    mocks.verifyAndFix.mockImplementation(
      scriptedRepair({ ok: true, status: "verified", errors: [], filesChanged: ["main.ts"], attempts: 1 }),
    );

    await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);

    // One create on the E2B template, one connect, one list by run, one kill: nothing on another provider.
    expect(mocks.createSandbox).toHaveBeenCalledOnce();
    expect(mocks.createSandbox).toHaveBeenCalledWith(
      "codenaya-node22",
      expect.objectContaining({ timeoutMs: 10 * 60_000, metadata: { projectId: "p1", runId: "run-under-test", purpose: "build-repair" } }),
    );
    expect(mocks.connectSandbox).toHaveBeenCalledOnce();
    expect(mocks.connectSandbox).toHaveBeenCalledWith("sbx_repair", expect.objectContaining({ apiKey: "e2b_key", timeoutMs: 10 * 60_000 }));
    expect(mocks.listSandboxes).toHaveBeenCalledOnce();
    expect(mocks.killSandbox.mock.calls).toEqual([["sbx_repair", { apiKey: "e2b_key" }]]);
  });

  it("keeps the failed note and the error outcome when the repair does not fix it", async () => {
    mocks.verifyAndFix.mockImplementation(
      scriptedRepair({
        ok: false,
        status: "failed",
        errors: [{ message: "still broken", kind: "build" }],
        filesChanged: ["main.ts"],
        attempts: 2,
        reason: "Build still fails after 2 repair attempt(s)",
      }),
    );

    await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);

    expect(mutationArgs("system:updateMessageContent").at(-1)).toMatchObject({
      content: `${NOTES}\n\n${BUILD_FAILED_NOTE}`,
      outcome: "error",
    });
    // What waits in the queue is held (ADR 0020).
    expect(mutationArgs("system:updateMessageContent").at(-1)).not.toHaveProperty("buildUnchecked");
    expect(mutationArgs("projects:completeFirstBuild")).toEqual([]);
    expect(mocks.killSandbox).toHaveBeenCalled();
  });

  it("holds repairs only when switched on, and names in the reply what was left out", async () => {
    mocks.verifyAndFix.mockImplementation(scriptedRepair({
      ok: false, status: "failed", filesChanged: [], attempts: 3, held: { paths: ["main.ts", "b.ts"] },
      errors: [{ file: "main.ts", message: "error TS2307: Cannot find module './absent'", kind: "type" }],
    }));
    const content = async () => {
      await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);
      return String(mutationArgs("system:updateMessageContent").at(-1)!.content);
    };
    vi.stubEnv("HOLD_REPAIRS", "true");
    const reply = await content();
    expect(mocks.verifyAndFix.mock.lastCall![0]).toMatchObject({ hold: true });
    expect(reply).toContain("**Fixes left out:** I also tried changes to `main.ts`, `b.ts`. They did not pass the check");
    expect(reply).toContain("The last error was `main.ts: error TS2307");
    // Read from the end of the reply elsewhere.
    expect(reply.endsWith(BUILD_FAILED_NOTE)).toBe(true);

    vi.stubEnv("HOLD_REPAIRS", "");
    await content();
    expect(mocks.verifyAndFix.mock.lastCall![0]).not.toHaveProperty("hold");
  });

  it("does not repair when the first check cannot finish, and keeps the unverified note", async () => {
    const actual = await vi.importActual<typeof import("../server/sandbox-repair")>("../server/sandbox-repair");
    mocks.verifyAndFix.mockImplementation(actual.verifyAndFix);
    const sandbox = fakeSandbox(
      vi.fn(async (command: string, { cwd }: { cwd?: string } = {}) => {
        if (command.startsWith("find")) {
          const listing = [...sandbox.fs]
            .filter(([path]) => path.startsWith(`${cwd}/`))
            .map(([path, content]) => `${content.length} ${path.slice(`${cwd}/`.length)}`);
          return { exitCode: 0, stdout: listing.join("\n"), stderr: "" };
        }
        // Too many new packages: the install outlasts its budget every time.
        if (command.startsWith("npm install")) throw new Error("deadline_exceeded");
        return { exitCode: 0, stdout: "", stderr: "" };
      }),
    );
    mocks.createSandbox.mockResolvedValue(sandbox);
    mocks.connectSandbox.mockResolvedValue(sandbox);

    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, UNCHECKED_RUN);

    expect(outcome.finalType).toBe("function-resolved");
    // The run's 8 turns and no repair turn.
    expect(outcome.inferenceBodies).toHaveLength(UNCHECKED_RUN.length);
    const checks = recordedSteps().filter((step) => String(step.id).startsWith("run-under-test:main:verify"));
    expect(checks.at(-1)).toMatchObject({ status: "error", error: expect.stringContaining("could not finish") });
    expect(mutationArgs("system:updateMessageContent").at(-1)).toMatchObject({
      content: `${SUMMARY}\n\n${BUILD_UNVERIFIED_NOTE}`,
      outcome: "error",
      buildUnchecked: true,
    });
    expect(mutationArgs("projects:completeFirstBuild")).toEqual([]);
    expect(mocks.killSandbox).toHaveBeenCalledWith("sbx_repair", { apiKey: "e2b_key" });
  });

  it.each([
    ["a verified run", () => vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" })), VITE_FILES],
    ["a run whose check could not finish", () => vi.fn(async () => Promise.reject(new Error("deadline_exceeded"))), VITE_FILES],
    ["a project the check cannot build", () => vi.fn(), [] as Row[]],
  ])("does not repair %s", async (_, run, files) => {
    projectFiles = files.map((file) => ({ ...file }));
    mocks.createSandbox.mockResolvedValue(fakeSandbox(run()));

    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: write("main.ts", "console.log(1);\n") },
      { data: toolCall("checkBuild") },
      { data: text(SUMMARY) },
      // A retry turn, for the check that could not finish.
      { data: toolCall("checkBuild") },
      { data: text(SUMMARY) },
    ]);

    expect(outcome.finalType).toBe("function-resolved");
    expect(mocks.verifyAndFix).not.toHaveBeenCalled();
    expect(mutationArgs("system:updateMessageContent")).toHaveLength(1);
  });

  it.each([
    ["a project the check cannot build", [] as Row[], "e2b_key"],
    ["no build sandbox", VITE_FILES, ""],
  ])("lets the queue go on after a run with %s", async (_, files, key) => {
    projectFiles = files.map((file) => ({ ...file }));
    vi.stubEnv("E2B_API_KEY", key);
    await drive({ modelId: "x-ai/grok-4.7" }, [
      { data: write("main.ts", "console.log(1);\n") }, { data: toolCall("checkBuild") }, { data: text(SUMMARY) },
      { data: toolCall("checkBuild") }, { data: text(SUMMARY) },
    ]);
    expect(mutationArgs("system:updateMessageContent").at(-1)).toMatchObject({
      content: `${SUMMARY}\n\n${BUILD_NOT_BUILT_NOTE}`, outcome: "error", buildUnchecked: true, ending: "build_unverified",
    });
  });

  it("does not start a sandbox for a project the check cannot build, even after a failed check", async () => {
    projectFiles = [];

    await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);

    expect(mocks.createSandbox).not.toHaveBeenCalled();
    expect(mocks.verifyAndFix).not.toHaveBeenCalled();
    expect(mutationArgs("system:updateMessageContent").at(-1)).toMatchObject({
      content: `${NOTES}\n\n${BUILD_FAILED_NOTE}`,
      outcome: "error",
    });
  });

  it("stops a failed or cancelled run's repair sandboxes, every one its run started", async () => {
    mocks.listSandboxes.mockReturnValue({
      nextItems: async () => [{ sandboxId: "sbx_first_try" }, { sandboxId: "sbx_retry" }],
    });

    const outcome = await drive({}, [], "", { function_id: "codenaya-process-message", run_id: "run_7" }, {
      fn: stopRepairSandboxes,
      eventName: "inngest/function.cancelled",
    });

    expect(outcome.finalType).toBe("function-resolved");
    expect(mocks.listSandboxes).toHaveBeenCalledWith({
      apiKey: "e2b_key",
      query: { metadata: { purpose: "build-repair", runId: "run_7" }, state: ["running"] },
    });
    expect(mocks.killSandbox.mock.calls.map(([id]) => id)).toEqual(["sbx_first_try", "sbx_retry"]);
  });

  it("looks for no sandbox without an E2B key", async () => {
    vi.stubEnv("E2B_API_KEY", "");

    await drive({}, [], "", { run_id: "run_7" }, {
      fn: stopRepairSandboxes,
      eventName: "inngest/function.failed",
    });

    expect(mocks.listSandboxes).not.toHaveBeenCalled();
  });

  it("runs only for the message run's ends, and never fails itself", async () => {
    const { triggers } = (stopRepairSandboxes as unknown as { opts: { triggers: unknown[] } }).opts;
    const filter = "event.data.function_id == 'codenaya-process-message'";
    expect(triggers).toEqual([
      { event: "inngest/function.failed", if: filter },
      { event: "inngest/function.cancelled", if: filter },
    ]);

    mocks.listSandboxes.mockImplementation(() => {
      throw new Error("E2B down");
    });
    const outcome = await drive({}, [], "", { run_id: "run_7" }, {
      fn: stopRepairSandboxes,
      eventName: "inngest/function.failed",
    });
    expect(outcome.finalType).toBe("function-resolved");
  });

  it("still stops the sandbox it knows when the lookup by run fails", async () => {
    mocks.verifyAndFix.mockImplementation(
      scriptedRepair({ ok: true, status: "verified", errors: [], filesChanged: ["main.ts"], attempts: 1 }),
    );
    mocks.listSandboxes.mockImplementation(() => {
      throw new Error("E2B down");
    });

    await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN);

    expect(mocks.killSandbox).toHaveBeenCalledWith("sbx_repair", { apiKey: "e2b_key" });
  });

  it("stops a cancelled run before the repair", async () => {
    const outcome = await drive({ modelId: "x-ai/grok-4.7" }, FAILED_RUN, "Build it", {}, {
      cancelWhen: () => mocks.createSandbox.mock.calls.length > 0,
    });

    expect(outcome.finalType).toBe("cancelled");
    expect(mocks.verifyAndFix).not.toHaveBeenCalled();
    expect(mutationArgs("system:updateMessageContent")).toEqual([]);
  });
});
