import {
  type AgentStep,
  APP_NOT_OPENING,
  BUILD_CHECK_UNFINISHED,
  BUILD_NOT_CHECKED,
  BUILD_VERIFIED,
  STATIC_CHECKS_FAILED,
  buildPathIndex,
  clampStepText,
} from "@/features/conversations/agent-steps";
import {
  type RepairEvent,
  type RepairResult,
  type VerifyAndFixOptions,
  verifyAndFix,
} from "@/features/conversations/server/sandbox-repair";
import {
  DEFAULT_INSTALL_COMMAND,
  type ProjectFile,
  WORK_DIR,
  projectFileEntries,
} from "@/features/sandbox-preview/server/project-sandbox";
import { killListed, listAll } from "@/features/sandbox-preview/server/provider/fanout";
import { runOrThrow } from "@/features/sandbox-preview/server/provider/helpers";
import { findProvider, parsePublicSandboxIdOrNull, toPublicSandboxId } from "@/features/sandbox-preview/server/provider/ids";
import { type SandboxPool, getSandboxPool } from "@/features/sandbox-preview/server/provider/registry";
import type { Sandbox } from "@/features/sandbox-preview/server/provider/types";
import { activeSetup } from "@/features/sandbox-preview/utils/project-setup";
import { convex } from "@/lib/convex-client";
import { readBuildFiles } from "@/features/projects/server/read-build-files";

import { api } from "../../../../convex/_generated/api";
import { withoutSecretFiles } from "../../../../convex/secretFiles";
import { BUILD_FAILED_NOTE, BUILD_REPAIRED_NOTE, BUILD_UNVERIFIED_NOTE } from "./build-check-gate";
import { isSafeProjectPath, projectFramework } from "./tools/check-build";

/**
 * The chat run's build repair after its own turns: when the run's changes
 * ended on a failed check (or none), `verifyAndFix` checks and repairs them in
 * a new sandbox before the run completes, so the fix needs no open tab.
 *
 * Always a new sandbox, never the user's preview: the repair spans many
 * steps and writes into its sandbox, and the preview may be stale (tab
 * closed), killed on reopen (#492) or hold the project's `.env`.
 */

/**
 * Repairs after the first check, each followed by a fresh check. With a
 * `fallbackModel`, these run on the cheap model, and one more on the fallback.
 */
export const MAX_SERVER_REPAIRS = 2;
/** Renewed by each connect; the provider reaps it after this if every kill is lost. */
const REPAIR_SANDBOX_TIMEOUT_MS = 10 * 60_000;
/**
 * The warm-up install's own budget. Each check installs again, from scratch,
 * within its 180 s; with the npm cache warm that is mostly linking.
 */
const INSTALL_TIMEOUT_MS = 240_000;
const UPLOAD_TIMEOUT_MS = 10_000;
/** Sandbox metadata, with the run's id, so the run's sandboxes can be found to stop. */
const REPAIR_PURPOSE = "build-repair";

/**
 * Stops every repair sandbox `runId` started: a retried provisioning step can
 * have started more than one. Also run when the run fails or is cancelled
 * (`stop-repair-sandboxes.ts`), which skips the run's own kill step.
 *
 * On every configured provider, as the project kill (ADR 0015 fan-out
 * resilience): the primary fails closed as before; a non-primary one whose list
 * or kill fails is cooled and skipped, and its sandboxes expire on their timeout.
 */
export const killRepairSandboxes = async (runId: string) => {
  const pool = getSandboxPool();
  if (!pool) return;
  const { providers, health } = pool;
  const running = await listAll(providers, { metadata: { purpose: REPAIR_PURPOSE, runId } }, health && { ...health, skip: "failing" });
  await killListed(providers, running, health, "repair sandbox");
};

/**
 * The project from Convex, in a new sandbox on whichever provider the pool's
 * `create` picks (failover included): returns its prefixed public id, so later steps reach
 * that provider, or null for a project the check does not build. Uploads too, so
 * imports of them resolve. Never secret files: install scripts and builds there
 * run agent-written code. No `image`: each adapter uses its own default.
 */
const provision = async (
  pool: SandboxPool,
  { projectId, internalKey, runId }: Pick<VerifyAndFixOptions, "projectId" | "internalKey" | "runId">,
) => {
  const rows = await readBuildFiles(internalKey, projectId);
  const pathOf = buildPathIndex(rows);
  const all: ProjectFile[] = [];
  const allUploads: Array<{ path: string; url: string }> = [];
  for (const row of rows) {
    const path = row.type === "file" ? pathOf(row._id) : undefined;
    if (!path || !isSafeProjectPath(path)) continue;
    if (typeof row.content === "string") all.push({ path, content: row.content });
    else if (row.storageUrl) allUploads.push({ path, url: row.storageUrl });
  }
  const files = withoutSecretFiles(all);
  const uploads = withoutSecretFiles(allUploads);
  // Any other project could never verify, so a repair would only spend.
  if (!projectFramework(files, [...files, ...uploads].map(({ path }) => path))) return null;
  // The repair checks with our commands: a pass would say nothing about a project that has its own.
  const setup = activeSetup((await convex.query(api.system.getProjectById, { internalKey, projectId }))?.settings);
  if (setup?.installCommand || setup?.buildCommand) return null;
  const sandbox = await pool.create({
    timeoutMs: REPAIR_SANDBOX_TIMEOUT_MS,
    metadata: { projectId, runId, purpose: REPAIR_PURPOSE },
  });
  try {
    await sandbox.writeFiles(projectFileEntries(files));
    for (const { path, url } of uploads) {
      const response = await fetch(url, { signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
      if (!response.ok) throw new Error(`Could not read upload ${path} (${response.status})`);
      await sandbox.writeFiles([{ path: `${WORK_DIR}/${path}`, data: await response.arrayBuffer() }]);
    }
  } catch (error) {
    await sandbox.kill().catch(() => {}); // Best effort: the provider reaps it anyway.
    throw error;
  }
  return toPublicSandboxId(sandbox);
};

const checkError = ({ errors = [], reason }: RepairEvent) =>
  reason
    ? reason.startsWith("Error:") ? reason : `${BUILD_CHECK_UNFINISHED} (${reason})`
    : clampStepText(
        `${errors[0]?.kind === "static" ? STATIC_CHECKS_FAILED : errors[0]?.kind === "open" ? APP_NOT_OPENING : "Error: Build failed"}: ` +
          errors.map(({ file, message }) => (file ? `${file}: ${message}` : message)).join("; "),
      );

/**
 * The run block's rows for a repair event: checks as checkBuild rows, a
 * repair as its note and, once done, its writes as an editFile row, so the
 * run's diff and revert include them (#225).
 */
export const repairSteps = (event: RepairEvent, now = Date.now()): AgentStep[] => {
  const { id, phase, attempt, status, reason, filesChanged = [], checks } = event;
  if (phase === "verify") {
    if (status === "running") return [{ id, kind: "tool", tool: "checkBuild", status, startedAt: now }];
    // A project this check cannot build is not an error, as with the checkBuild tool.
    if (status === "done" || reason === BUILD_NOT_CHECKED) {
      return [{ id, kind: "tool", tool: "checkBuild", status: "done", text: status === "done" ? BUILD_VERIFIED : reason, ...(checks ? { checks } : {}), startedAt: now, endedAt: now }];
    }
    return [{ id, kind: "tool", tool: "checkBuild", status: "error", error: checkError(event), ...(checks ? { checks } : {}), startedAt: now, endedAt: now }];
  }
  if (status === "running") {
    return [{
      id,
      kind: "thinking",
      text: `The build check failed, so the agent is fixing it (attempt ${attempt}).`,
      status: "done",
      startedAt: now,
    }];
  }
  return filesChanged.length > 0
    ? [{ id: `${id}:files`, kind: "tool", tool: "editFile", targets: filesChanged, status: "done", startedAt: now, endedAt: now }]
    : [];
};

/** Only "true" keeps a repair out of the user's project until its check passed (#350). */
const holdsRepairs = () => process.env.HOLD_REPAIRS === "true";

const MAX_NAMED_FILES = 5;

/** Names the changes that were tried and left out: the reply must not hide them. */
const leftOutNote = ({ held, status, errors }: RepairResult) => {
  if (!held) return undefined;
  const code = (text: string) => `\`${text.replaceAll("`", "'")}\``;
  const more = held.paths.length - MAX_NAMED_FILES;
  const files = held.paths.slice(0, MAX_NAMED_FILES).map(code).join(", ") + (more > 0 ? ` and ${more} more` : "");
  const why = held.changedMeanwhile
    ? `They passed the check in a copy of your project, but ${code(held.changedMeanwhile)} was changed meanwhile, so your files stay as they are.`
    : status === "failed"
      ? "They did not pass the check in a copy of your project, so your files stay as they were."
      : "They could not be checked to the end in a copy of your project, so your files stay as they were.";
  const [error] = errors;
  const last = status === "failed" && error
    ? ` The last error was ${code(clampStepText(`${error.file ? `${error.file}: ` : ""}${error.message}`.replace(/\s+/g, " ")).slice(0, 300))}.`
    : "";
  return `**Fixes left out:** I also tried changes to ${files}. ${why}${last}`;
};

/** Whether the run's build ends verified, and the notes its reply gets, after a repair. `note` stays the reply's end. */
export const repairOutcome = (repair: RepairResult, noteBefore: string | undefined) => ({
  leftOut: leftOutNote(repair),
  ...buildOutcome(repair, noteBefore),
});

const buildOutcome = (repair: RepairResult, noteBefore: string | undefined) => {
  if (repair.ok) return { verified: true, note: BUILD_REPAIRED_NOTE };
  if (repair.status === "failed") return { verified: false, note: BUILD_FAILED_NOTE };
  // Not checked again: the run's own note holds unless the repair changed files.
  return { verified: false, note: repair.filesChanged.length > 0 ? BUILD_UNVERIFIED_NOTE : noteBefore };
};

/**
 * Checks and repairs the project in a new sandbox, each part a durable step.
 * Null when there is no build sandbox to use. Never throws.
 */
export const repairBuild = async ({
  step,
  recordSteps,
  fallbackModel,
  ...options
}: Pick<VerifyAndFixOptions, "projectId" | "internalKey" | "runId" | "messageId" | "model" | "onResponse" | "signal" | "supervised"> & {
  /** Takes over once the repairs on `model` (a cheap one) fail or change nothing. */
  fallbackModel?: VerifyAndFixOptions["model"];
  step: NonNullable<VerifyAndFixOptions["step"]>;
  /** Upserts the rows `build` returns into the run block, in a step. */
  recordSteps: (build: () => AgentStep[]) => Promise<void>;
}): Promise<RepairResult | null> => {
  const pool = getSandboxPool();
  if (!pool) return null;

  const publicId = (await step("provision-repair-sandbox", async () => {
    try {
      return await provision(pool, options);
    } catch (error) {
      console.error("[build-repair] could not start the repair sandbox", error);
      return null;
    }
  })) as string | null;
  // An unprefixed id (a step memoized before ids carried their provider) is E2B's.
  const target = publicId ? parsePublicSandboxIdOrNull(publicId) : null;
  const provider = target && findProvider(pool.providers, target);
  if (!target || !provider) return null;

  let connected: Promise<Sandbox> | undefined;
  const sandbox = () =>
    (connected ??= provider.connect(target.nativeId, { timeoutMs: REPAIR_SANDBOX_TIMEOUT_MS }));

  // Fills the npm cache, so the checks' own installs fit their budget.
  await step("install-repair-sandbox", async () => {
    try {
      await runOrThrow(await sandbox(), DEFAULT_INSTALL_COMMAND, {
        cwd: WORK_DIR,
        timeoutMs: INSTALL_TIMEOUT_MS,
        requestTimeoutMs: INSTALL_TIMEOUT_MS,
      });
    } catch (error) {
      // The first check installs again and reports what failed.
      console.error("[build-repair] warm-up install failed", error instanceof Error ? error.message : error);
    }
    return null;
  });

  const result = await verifyAndFix({
    ...options,
    sandbox,
    // `provision` writes project files only, never variables or secret files: no value to print.
    secrets: [],
    ...(holdsRepairs() && { hold: true }),
    ...(fallbackModel
      ? { fallback: { model: fallbackModel, after: MAX_SERVER_REPAIRS }, maxAttempts: MAX_SERVER_REPAIRS + 1 }
      : { maxAttempts: MAX_SERVER_REPAIRS }),
    step,
    onEvent: (event) => recordSteps(() => repairSteps(event)),
  });

  await step("kill-repair-sandbox", async () => {
    await killRepairSandboxes(options.runId).catch(async (error) => {
      console.error("[build-repair] could not stop the repair sandboxes", error);
      // At least the one this run knows; best effort, its provider reaps it anyway.
      const known = [{ ...target, id: target.nativeId }];
      await killListed(pool.providers, known, pool.health, "repair sandbox").catch(() => {});
    });
    return null;
  });
  return result;
};
