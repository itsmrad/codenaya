import { z } from "zod";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { parseJsonBody } from "@/lib/parse-json-body";
import { errorLabel } from "@/lib/convex-error";
import { checkRateLimit, rateLimitedResponse } from "@/lib/rate-limit";
import { recoverEsbuild } from "@/features/sandbox-preview/server/recover-esbuild";
import {
  DEFAULT_INSTALL_COMMAND,
  projectFileEntries,
  projectFilesSchema,
  removeProjectFiles,
} from "@/features/sandbox-preview/server/project-sandbox";
import { isRemovablePath } from "@/features/sandbox-preview/utils/file-tree";
import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import { SANDBOX_GONE } from "@/features/sandbox-preview/utils/sandbox-error";
import { canonicalSandboxIdOrNull, parsePublicSandboxIdOrNull } from "@/features/sandbox-preview/server/provider/ids";
import { SandboxTimeoutError } from "@/features/sandbox-preview/server/provider/types";
import { pauseOnLeave } from "@/features/sandbox-preview/server/paused-previews";
import { REVOKED_RUNTIME_MESSAGE, isRevokedRuntime, killOwnConnected } from "@/features/sandbox-preview/server/runtime-fence";
import {
  forgetSandbox,
  getOwnedSandbox,
  readOwnedSandbox,
  requestReinstall,
  waitForReinstall,
} from "@/features/sandbox-preview/server/sandbox-registry";
import {
  BOOT_INSTALL_ENVS,
  DevServerStartError,
  fallbackDevStart,
  installWithDevServerStopped,
  proxyTargetPort,
} from "@/features/sandbox-preview/server/dev-server";
import { sandboxSetup } from "@/features/sandbox-preview/server/saved-setup";
import {
  REINSTALL_DEBOUNCE_MS,
  debounceSerial,
} from "@/features/sandbox-preview/server/debounce-serial";
import {
  installFailure,
  type InstallFailure,
} from "@/features/sandbox-preview/server/install-failure";
import {
  boundedTimeout,
  streamBudget,
} from "@/features/sandbox-preview/server/stream-budget";

/** Vercel Hobby's maximum. A sync's install is bounded to answer before it (#492). */
export const maxDuration = 300;

/** A project holds at most this many files (MAX_PROJECT_FILES in convex/files.ts). */
const MAX_PATHS = 5000;

const patchSchema = z
  .object({
    files: z.array(projectFilesSchema.element),
    /** Deleted or renamed files. Absent from clients that predate removals. */
    removed: z
      .array(z.string().refine(isRemovablePath, "Invalid path"))
      .max(MAX_PATHS)
      .optional(),
    /** New or changed binary files, by path only: the server looks up the blobs of `projectId` itself. */
    binaries: z.array(z.string()).max(MAX_PATHS).optional(),
    projectId: z.string().optional(),
  })
  .refine((body) => body.files.length > 0 || body.removed?.length || body.binaries?.length, "No files provided");

const recoverySchema = z.object({ action: z.literal("recover-esbuild") });
const CHECK_RATE_LIMIT = { scope: "sandbox-check", limit: 60, windowMs: 60_000 };
const RECOVERY_RATE_LIMIT = { scope: "sandbox-esbuild-recovery", limit: 30, windowMs: 60_000 };

type Install = () => Promise<InstallFailure | undefined>;

interface InstallQueue {
  queue: ReturnType<typeof debounceSerial>;
  /** The latest sync's install; a burst runs only the last one. */
  install: Install;
  outcome?: { failure?: InstallFailure } | { error: unknown };
  /** Syncs awaiting this queue; the last one out removes it. */
  waiting: number;
}

/**
 * One debounced, serial install per sandbox for syncs this instance handles, so
 * a burst of package.json syncs installs once and starts the dev server once (#486).
 */
const installQueues = new Map<string, InstallQueue>();

/** "abc" and "e2b:abc" are one sandbox, so they share one queue. Ids are validated first (see `notFound`). */
const queueKey = (sandboxId: string) => canonicalSandboxIdOrNull(sandboxId) ?? sandboxId;

/** The answer for a malformed, unknown, ended or foreign id alike, so none can be told apart. The code tells it from a proxy's 404. */
const notFound = () => Response.json({ error: "Sandbox not found", code: SANDBOX_GONE }, { status: 404 });

/** A preview killed for holding outdated env values (runtime-fence.ts). */
const revoked = () => Response.json({ error: REVOKED_RUNTIME_MESSAGE, code: "env_changed" }, { status: 409 });

const installAfterBurst = async (publicId: string, install: Install) => {
  const sandboxId = queueKey(publicId);
  let entry = installQueues.get(sandboxId);
  if (!entry) {
    const created: InstallQueue = {
      install,
      waiting: 0,
      queue: debounceSerial(async () => {
        try {
          created.outcome = { failure: await created.install() };
        } catch (error) {
          created.outcome = { error };
        }
      }, REINSTALL_DEBOUNCE_MS),
    };
    installQueues.set(sandboxId, created);
    entry = created;
  }
  entry.install = install;
  entry.queue.schedule();
  entry.waiting++;
  await entry.queue.idle();
  // Idle, and nobody scheduled since: drop it, so the map doesn't grow per sandbox.
  if (--entry.waiting === 0) installQueues.delete(sandboxId);
  const outcome = entry.outcome;
  if (outcome && "error" in outcome) throw outcome.error;
  return outcome?.failure;
};

interface RouteParams {
  params: Promise<{ sandboxId: string }>;
}

/**
 * GET /api/sandbox/[sandboxId]
 *
 * Whether the preview still runs, for an open tab. It only reads: asking never extends the
 * sandbox's life. `endsInMs` is what is left of it, since the client's clock may be off.
 * Anything but 200 and our own 404 means unknown.
 */
export async function GET(_request: Request, { params }: RouteParams) {
  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;
  const limit = checkRateLimit(userId, CHECK_RATE_LIMIT);
  if (!limit.allowed) return rateLimitedResponse(limit);
  const { sandboxId } = await params;
  try {
    const info = await readOwnedSandbox(sandboxId, userId);
    if (!info) return notFound();
    return Response.json({ status: "running", endsInMs: info.endAt.getTime() - Date.now() });
  } catch (error) {
    // Never the provider's text: on a user's account it could echo their key.
    console.warn("[sandbox] Could not check a preview", errorLabel(error));
    return Response.json({ error: "The preview could not be checked" }, { status: 502 });
  }
}

/**
 * DELETE /api/sandbox/[sandboxId]
 *
 * Kills an E2B sandbox to free up the slot.
 * Called on unmount, navigation away, or manual restart.
 * `?leave=<boot id>`: the owner left that boot's preview, which is paused where that is on (#361).
 */
export async function DELETE(request: Request, { params }: RouteParams) {
  const { userId, unauthorized } = await requireUserId();

  if (unauthorized) {
    return unauthorized;
  }

  const { sandboxId } = await params;
  const target = parsePublicSandboxIdOrNull(sandboxId);
  if (!target) return notFound();

  const leftBootId = new URL(request.url).searchParams.get("leave");
  if (leftBootId) {
    // No clear answer: end it as before rather than leave it running.
    const outcome = await pauseOnLeave(sandboxId, userId, leftBootId).catch((error: unknown) => {
      console.warn("[sandbox] Could not pause a preview", errorLabel(error));
      return "kill" as const;
    });
    if (outcome === "gone") return notFound();
    if (outcome === "paused") return Response.json({ success: true });
  }

  if (target.account !== undefined) {
    try {
      if (!(await killOwnConnected({ ...target, account: target.account }, userId))) return notFound();
      forgetSandbox(sandboxId);
      return Response.json({ success: true });
    } catch (error) {
      forgetSandbox(sandboxId);
      console.warn("[sandbox] A sandbox on a connected account was not stopped", errorLabel(error));
      // Unlike on our account, it may run on, and at the user's cost.
      return Response.json({ success: false, error: "The sandbox could not be stopped" }, { status: 502 });
    }
  }

  try {
    const sandbox = await getOwnedSandbox(sandboxId, userId);

    if (!sandbox) {
      return notFound();
    }

    forgetSandbox(sandboxId);
    await sandbox.kill();

    return Response.json({ success: true });
  } catch (error) {
    // Sandbox may already be dead — that's fine
    const message = error instanceof Error ? error.message : "Unknown error";

    return Response.json(
      { success: false, error: message },
      { status: 200 } // Return 200 even on failure — sandbox is gone either way
    );
  }
}

/**
 * POST /api/sandbox/[sandboxId]?_method=DELETE
 *
 * Supports navigator.sendBeacon() cleanup and the recover-esbuild action (#776).
 */
export async function POST(request: Request, { params }: RouteParams) {
  const url = new URL(request.url);
  const method = url.searchParams.get("_method");

  if (method === "DELETE") {
    return DELETE(request, { params });
  }

  const { userId, unauthorized } = await requireUserId();
  if (unauthorized) return unauthorized;
  const limit = checkRateLimit(userId, RECOVERY_RATE_LIMIT);
  if (!limit.allowed) return rateLimitedResponse(limit);
  const { invalid } = await parseJsonBody(request, recoverySchema);
  if (invalid) return invalid;
  const { sandboxId } = await params;
  if (!canonicalSandboxIdOrNull(sandboxId)) return notFound();
  try {
    const sandbox = await getOwnedSandbox(sandboxId, userId);
    if (!sandbox) return notFound();
    // Restarting its dev server would load the outdated values again.
    if (await isRevokedRuntime(sandboxId)) return revoked();
    // A package.json sync may be queued but not yet visible in commands.list().
    const status = installQueues.has(queueKey(sandboxId)) ? "busy" : await recoverEsbuild(sandbox);
    return Response.json({ status });
  } catch {
    // Never return E2B exception text: it can contain the command's environment.
    console.warn("[sandbox-recovery] Dev server recovery failed");
    return Response.json({ error: "Preview recovery failed" }, { status: 502 });
  }
}

/**
 * PATCH /api/sandbox/[sandboxId]
 *
 * Syncs file changes to a running sandbox for hot-reload.
 * Accepts { path, content } objects to write, `removed` paths to delete and `binaries` paths to
 * copy from storage; `writtenBinaries` names the ones that arrived. A changed package.json
 * re-runs the install so dependencies added after the boot are there (#254).
 * A failed install answers `installFailed` with its exit code and npm error
 * code, so the preview can show it after the boot stream has ended (#497).
 */
export async function PATCH(request: Request, { params }: RouteParams) {
  const budget = streamBudget(Date.now());
  const { userId, unauthorized } = await requireUserId();

  if (unauthorized) {
    return unauthorized;
  }

  const { sandboxId } = await params;

  const { data, invalid } = await parseJsonBody(request, patchSchema);

  if (invalid) {
    return invalid;
  }

  const { files, removed, binaries, projectId } = data;
  if (!canonicalSandboxIdOrNull(sandboxId)) return notFound();

  const WORK_DIR = "/home/user/app";

  try {
    const sandbox = await getOwnedSandbox(sandboxId, userId);

    if (!sandbox) {
      return notFound();
    }
    // A sync can restart the dev server, which would load the outdated values again.
    if (await isRevokedRuntime(sandboxId)) {
      forgetSandbox(sandboxId);
      return revoked();
    }

    // Removals first: a file may be turning into a folder, and a path in both stays.
    if (removed?.length) await removeProjectFiles(sandbox, removed, WORK_DIR);
    // One request for the whole batch instead of one per file.
    if (files.length) await sandbox.writeFiles(projectFileEntries(files, WORK_DIR));
    let writtenBinaries: string[] | undefined = binaries?.length ? [] : undefined;
    const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
    if (binaries?.length && projectId && internalKey) {
      const { found: project } = await requireOwnedProject({ internalKey, userId, projectId });
      if (project) {
        const { writeProjectBinaries } = await import("@/features/sandbox-preview/server/write-binaries");
        writtenBinaries = await writeProjectBinaries(sandbox, project._id, internalKey, binaries).catch((error) => {
          console.warn("[sandbox] Could not read binary project files", errorLabel(error));
          return [];
        });
      }
    }

    // The instance that booted the sandbox installs through the boot stream,
    // where the output reaches the terminal. Any other instance, or any sync
    // after that stream has ended (#492), installs here.
    let installFailed: InstallFailure | undefined;
    if (files.some((file) => file.path === "package.json")) {
      if (requestReinstall(sandboxId)) {
        await waitForReinstall(sandboxId);
      } else {
        const setup = await sandboxSetup(sandbox, userId);
        const command = setup?.installCommand || DEFAULT_INSTALL_COMMAND;
        let failed: InstallFailure | undefined;
        installFailed = await installAfterBurst(sandboxId, async () =>
          installWithDevServerStopped(sandbox, async () => {
            // Retain only the safe npm code for a timeout; output and exception
            // messages may include injected secrets, even ones since rotated (#498).
            let tail = "";
            let timeoutFailure: InstallFailure = { exitCode: 124 };
            const observe = (chunk: string) => {
              tail = (tail + chunk).slice(-8192);
              const failure = installFailure({ exitCode: 124, stdout: tail, stderr: "" });
              if (failure.code) timeoutFailure = failure;
            };
            // A non-zero exit resolves: it is the app's failure, not a dead sandbox (#491).
            const result = await sandbox
              .run(command, {
                cwd: WORK_DIR,
                envs: BOOT_INSTALL_ENVS,
                timeoutMs: boundedTimeout(5 * 60 * 1000, budget.left()),
                onStdout: observe,
                onStderr: observe,
              })
              .catch((error: unknown) => {
                if (error instanceof SandboxTimeoutError) return null;
                throw error;
              });
            failed = !result ? timeoutFailure : result.exitCode !== 0 ? installFailure(result) : undefined;
            return failed;
          }, {}, fallbackDevStart(files, setup?.devCommand, WORK_DIR, (await proxyTargetPort(sandbox)) ?? setup?.port)).catch((error: unknown) => {
            // The failed install is the primary error: the client offers its fix, then the next sync starts the server.
            if (failed && error instanceof DevServerStartError) return failed;
            throw error;
          }),
        );
      }
    }

    return Response.json({ success: true, synced: files.length, writtenBinaries, installFailed });
  } catch (error) {
    if (error instanceof DevServerStartError) {
      return Response.json({ success: false, error: error.message, code: "dev_server_unavailable" }, { status: 503 });
    }
    // The cached handle may belong to a sandbox that has since died.
    forgetSandbox(sandboxId);
    // Its own errors don't prove that, so ask the provider. No clear answer leaves the sync's error.
    const isGone = await readOwnedSandbox(sandboxId, userId).then((info) => !info, () => false);
    if (isGone) return notFound();

    // On a user's account the text is E2B's own, which could echo their key.
    const isOnConnection = parsePublicSandboxIdOrNull(sandboxId)?.account !== undefined;
    const message = isOnConnection ? "The preview could not be updated" : error instanceof Error ? error.message : "Unknown error";

    return Response.json({ success: false, error: message }, { status: 500 });
  }
}
