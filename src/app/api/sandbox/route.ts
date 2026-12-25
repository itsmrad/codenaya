import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireUserId } from "@/features/auth/server/require-user-id";
import { parseJsonBody } from "@/lib/parse-json-body";
import { errorLabel } from "@/lib/convex-error";
import {
  SANDBOX_CREATE_RATE_LIMIT,
  checkRateLimit,
  rateLimitedResponse,
} from "@/lib/rate-limit";

import {
  serialiseDotenv,
  toProcessEnv,
} from "@/features/integrations/dotenv";
import {
  resolveProjectEnv,
  secretValuesFrom,
} from "@/features/integrations/server/env/resolve-env";
import { createStreamRedactor } from "@/features/integrations/server/env/stream-redactor";
import { requireOwnedProject } from "@/features/projects/server/require-owned-project";
import {
  DEFAULT_INSTALL_COMMAND,
  MAX_LIVE_SANDBOXES,
  WORK_DIR,
  atLiveSandboxCap,
  killProjectPreviews,
  projectFileEntries,
  projectFilesSchema,
  stopSandboxCommands,
} from "@/features/sandbox-preview/server/project-sandbox";
import {
  type ChosenAccount,
  SandboxAccountError,
  assertStillConnected,
  describeAccountFailure,
  openChosenAccount,
} from "@/features/sandbox-preview/server/chosen-account";
import { KILL_TIMEOUT_MS, openUserConnections } from "@/features/sandbox-preview/server/connected-accounts";
import {
  BOOT_ID_TAG,
  discardPausedPreview,
  findPausedPreview,
  wakePausedPreview,
} from "@/features/sandbox-preview/server/paused-previews";
import { createProviderCooldown } from "@/features/sandbox-preview/server/provider/failover";
import { runOrThrow } from "@/features/sandbox-preview/server/provider/helpers";
import { isPreviewPauseEnabled, parseProviderConfig } from "@/features/sandbox-preview/server/provider/config";
import {
  accountKey,
  canonicalSandboxIdOrNull,
  clientSandboxId,
  parsePublicSandboxIdOrNull,
  toPublicSandboxId,
} from "@/features/sandbox-preview/server/provider/ids";
import {
  createSandbox,
  fanoutHealth,
  getConfiguredProviders,
  isMultiProvider,
} from "@/features/sandbox-preview/server/provider/registry";
import {
  type ConnectedProvider,
  type Sandbox,
  SandboxConfigError,
  SandboxRateLimitError,
} from "@/features/sandbox-preview/server/provider/types";
import { recordSandboxRunning, recordSetupWorked } from "@/features/sandbox-preview/server/record-sandbox-running";
import {
  REVOKED_RUNTIME_MESSAGE,
  RuntimeAdmissionError,
  admitSecretRuntime,
  killRevokedRuntimes,
  retryKillLater,
} from "@/features/sandbox-preview/server/runtime-fence";
import {
  forgetSandbox,
  getOwnedSandbox,
  rememberSandbox,
} from "@/features/sandbox-preview/server/sandbox-registry";
import {
  REINSTALL_DEBOUNCE_MS,
  debounceSerial,
} from "@/features/sandbox-preview/server/debounce-serial";
import {
  boundedTimeout,
  streamBudget,
} from "@/features/sandbox-preview/server/stream-budget";
import {
  DEV_COMMAND_ENV,
  PROXY_TARGET_ENV,
  PREVIEW_PROXY_PORT,
  BOOT_INSTALL_ENVS,
  DEV_SERVER_ENVS,
  DevServerStartError,
  PROXY_SCRIPT_PATH,
  SHORT_CALL_MS,
  devServerGone,
  installWithDevServerStopped,
  runDevServer,
  type DevStart,
} from "@/features/sandbox-preview/server/dev-server";
import { expoPhoneEnabled } from "@/features/conversations/inngest/expo-starter";
import { EXPO_GUARD_FAILED } from "@/features/sandbox-preview/server/expo-guard";
import {
  createBridgeInjector,
  rewriteProxyHeaders,
  shouldInjectBridge,
} from "@/features/sandbox-preview/server/preview-proxy";
import { parsePortFromOutput, waitForServerPort } from "@/features/sandbox-preview/server/server-port";
import { starterPackagesCommand } from "@/features/sandbox-preview/server/starter-packages";
import { appendHostFlag, detectFrameworkFromFiles, EXPO_PORT } from "@/features/sandbox-preview/utils/dev-command";
import { activeSetup, needsInstall, type ProjectSetup } from "@/features/sandbox-preview/utils/project-setup";
import {
  missingReferencedFiles,
  undeclaredPackages,
} from "@/features/sandbox-preview/utils/missing-references";
import { nodeIncompatibility } from "@/features/sandbox-preview/utils/node-compat";
import { PREVIEW_BRIDGE_SCRIPT } from "@/features/sandbox-preview/utils/preview-bridge";
import type { SandboxErrorKind } from "@/features/sandbox-preview/utils/sandbox-error";
import {
  recordBootPhase,
  type BootHistory,
  type BootPhase,
} from "@/features/sandbox-preview/utils/boot-phase";
import {
  NOTHING_TO_PREVIEW,
  STATIC_SERVE_COMMAND,
  bootPlan,
} from "@/features/sandbox-preview/utils/boot-plan";
import { convex } from "@/lib/convex-client";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/**
 * POST /api/sandbox
 *
 * Creates an E2B sandbox, writes project files, installs dependencies,
 * and starts the dev server. Streams terminal output back as NDJSON so
 * the client can render it in real-time.
 *
 * Response format (NDJSON – one JSON object per line):
 *   { "type": "status", "status": "installing" | "running" }
 *   { "type": "phase",  "phase": BootPhase, "at": <epoch ms> }
 *   { "type": "output", "data": "..." }
 *   { "type": "ready",  "sandboxId": "...", "previewUrl": "...", "endsInMs"?: <ms until the sandbox ends>, "bootId"?: "..." }
 *   { "type": "resume", "sandboxId": "...", "bootId"?: "..." }
 *   { "type": "retry" }
 *   { "type": "error",  "message": "...", "code": SandboxErrorKind, "reason"?: AccountFailureReason }
 *
 * The stream ends itself before Vercel's limit (#492). After `ready` it just
 * closes and the preview keeps running. Before `ready` it sends `resume`, and
 * the client boots again on that sandbox by posting it as `resumeSandboxId`.
 *
 * With SANDBOX_PAUSE_PREVIEWS a boot wakes the project's paused preview (#361). When that
 * fails it sends `retry`, and the same request again gets a new sandbox. `bootId` goes back
 * with the leave that pauses it.
 */

/** Vercel Hobby's maximum; the stream ends itself before it (stream-budget.ts). */
export const maxDuration = 300;

const requestSchema = z.object({
  files: projectFilesSchema,
  projectId: z.string().optional(),
  /** A sandbox this user's earlier boot ran out of time on (#492). */
  resumeSandboxId: z.string().optional(),
  /** A Restart: a new sandbox, not the project's paused one. */
  fresh: z.boolean().optional(),
});

const SANDBOX_TIMEOUT_MS = 60 * 60 * 1000; // 1 hour (E2B free plan max)
const INSTALL_TIMEOUT_MS = 5 * 60 * 1000;
/** For reading when the sandbox ends; without it the client only learns later that it did. */
const END_READ_TIMEOUT_MS = 5_000;
/** For the one create on a user's account. */
const CREATE_TIMEOUT_MS = 60_000;

/** A failed boot in our own words, which are shown as they are. */
class BootError extends Error {}

export async function POST(request: Request) {
  const budget = streamBudget(Date.now());
  const { userId, unauthorized } = await requireUserId();

  if (unauthorized) {
    return unauthorized;
  }

  const rateLimit = checkRateLimit(userId, SANDBOX_CREATE_RATE_LIMIT);
  if (!rateLimit.allowed) {
    return rateLimitedResponse(rateLimit);
  }

  // Read per request: the cap, the kill and the lookup span every configured provider.
  const providerConfig = parseProviderConfig();
  const providers = getConfiguredProviders(providerConfig);
  const health = fanoutHealth(providerConfig);

  if (!providers.length) {
    return Response.json(
      {
        error:
          "No sandbox provider is configured on the Codenaya server. Add its keys " +
          "(see .env.example) to the hosting environment and restart or redeploy the app.",
        code: "config" satisfies SandboxErrorKind,
      },
      { status: 503 },
    );
  }

  const { data: body, invalid } = await parseJsonBody(request, requestSchema);

  if (invalid) {
    return invalid;
  }

  const { files, resumeSandboxId } = body;
  const projectId = body.projectId as Id<"projects"> | undefined;

  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  /** The project's saved commands and port; read here, never taken from the request. */
  let setup: ProjectSetup | undefined;

  // The project's decrypted secrets go into this sandbox, which runs the
  // caller's files and commands, so only its owner may name it (#208).
  if (projectId) {
    if (!internalKey) {
      return Response.json(
        { error: "Server configuration error", code: "config" satisfies SandboxErrorKind },
        { status: 500 },
      );
    }

    const { found: project, notFound } = await requireOwnedProject({
      internalKey,
      userId,
      projectId,
    });

    if (notFound) {
      return notFound;
    }
    setup = activeSetup(project.settings);

    // Retry kills of this project's outdated previews first: one whose kill
    // failed blocks admission, and one being resumed must not be.
    const swept = await killRevokedRuntimes(internalKey, { projectId });
    if (resumeSandboxId && swept.sandboxIds.includes(canonicalSandboxIdOrNull(resumeSandboxId) ?? "")) {
      return Response.json(
        { error: REVOKED_RUNTIME_MESSAGE, code: "transient" satisfies SandboxErrorKind },
        { status: 409 },
      );
    }
  }

  /** The user's account a new sandbox goes to; null on ours. A resumed one is on the account its id names. */
  let chosen: ChosenAccount | null = null;
  let isAtCap = false;
  /** This boot's own id, for the leave that pauses its preview; null when none can be paused. */
  let bootId: string | null = null;
  /** The project's paused preview, which this boot tries to wake. */
  let pausedId: string | null = null;
  // A resumed boot reuses a sandbox the cap already counts.
  if (!resumeSandboxId) {
    let connections: ConnectedProvider[] = [];
    try {
      // Before any kill: a choice that can't be used leaves the running preview alone.
      chosen = await openChosenAccount({ userId, projectId });
      if (projectId) connections = await openUserConnections(userId);
    } catch (error) {
      return Response.json(await describeAccountFailure(error, chosen), { status: 503 });
    }

    if (projectId && internalKey && isPreviewPauseEnabled()) {
      const paused = { internalKey, userId, projectId };
      if (!chosen) bootId = randomUUID();
      if (chosen || body.fresh) await discardPausedPreview(paused);
      else pausedId = await findPausedPreview(paused);
    }
    // After a reload its pause may not be done, and it still counts as running.
    const except = pausedId ? [pausedId] : [];

    try {
      // A new boot replaces this project's earlier preview, which may be an orphan.
      if (projectId) {
        // The chosen account must answer; any other that doesn't is skipped, ours too, and cools down for nobody.
        const killHealth = chosen
          ? { primary: accountKey(chosen.provider.id, chosen.provider.account), fallbacks: [], cooldown: createProviderCooldown() }
          : health;
        const killed = await killProjectPreviews([...providers, ...connections], userId, projectId, killHealth, ...except);
        killed.forEach(forgetSandbox);
      }
      isAtCap = chosen ? await atLiveSandboxCap([chosen.provider], userId) : await atLiveSandboxCap(providers, userId, health, ...except);
    } catch (error) {
      if (!chosen) throw error;
      return Response.json(await describeAccountFailure(error, chosen), { status: 503 });
    }
  }

  if (isAtCap) {
    return Response.json(
      {
        error:
          `You already have ${MAX_LIVE_SANDBOXES} cloud previews running. ` +
          "Close one, or wait for it to expire, then try again.",
        code: "rate_limit" satisfies SandboxErrorKind,
      },
      { status: 429 },
    );
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      // ─── Environment variables ───
      //
      // Resolved before the redactor is created, because the redactor needs the
      // secret values in order to strip them from the output stream.
      //
      // Non-fatal: a project whose integrations are broken should still get a
      // preview, just without those variables. `envWarnings` tells the user which.
      let envEntries: Array<{ key: string; value: string }> = [];
      /** From the same resolution as `envEntries`; null hides the output. */
      let secretValues: string[] | null = [];
      const envWarnings: string[] = [];
      /** The env generation a boot injecting secrets must be admitted at; null when it injects none. */
      let fenceGeneration: number | null = null;

      if (projectId && internalKey) {
        try {
          // The variables and their generation in one read, so admission
          // checks the same env state that is injected.
          const manifest = await convex.query(api.runtimeHandles.getBootManifest, {
            internalKey,
            projectId,
          });

          const resolved = await resolveProjectEnv(manifest?.records ?? []);
          // Only a boot that injects secrets is fenced; the rest boot as before.
          if (manifest && resolved.secretEntries.length > 0) {
            fenceGeneration = manifest.generation;
          }

          // E2B runs server-side, so both public and secret values are safe here.
          // This is the difference from the WebContainer path, which gets public
          // values only.
          envEntries = [...resolved.publicEntries, ...resolved.secretEntries];
          secretValues = secretValuesFrom(resolved);

          if (resolved.failedKeys.length > 0) {
            envWarnings.push(
              `Could not decrypt ${resolved.failedKeys.length} variable(s): ` +
                `${resolved.failedKeys.join(", ")}. They were not injected.`,
            );
          }
        } catch (error) {
          console.error("[sandbox] env resolution failed", error);
          // Nothing is injected now (`envEntries` stays empty), but a resumed
          // sandbox can still hold an earlier boot's `.env`.
          if (resumeSandboxId) secretValues = null;
          envWarnings.push(
            "Environment variables could not be loaded for this preview.",
          );
        }
      }

      // Every byte written to the client passes through this. Install and dev
      // output routinely echoes configuration, and a stack trace from a failed
      // connection commonly embeds a full DSN — without redaction, injecting
      // secrets into the sandbox would deliver them straight to the browser.
      //
      // One per writer (the route's own text, stdout, stderr): a chunk from one
      // landing between two chunks of another would split a value they carry.
      // Hidden output shares one, so its notice is shown once.
      const hidden = secretValues === null ? createStreamRedactor(null) : null;
      const newRedactor = () => hidden ?? createStreamRedactor(secretValues);
      const redactor = newRedactor();
      const stdoutRedactor = newRedactor();
      const stderrRedactor = newRedactor();

      const send = (data: Record<string, unknown>, through = redactor) => {
        try {
          // Only the free-text `data` field can contain process output; status and
          // url fields are ours. Redacting just that field keeps JSON structure
          // intact, which redacting the serialised envelope would not.
          const safe =
            typeof data.data === "string"
              ? { ...data, data: through.push(data.data) }
              : data;

          // A fully-redacted chunk can reduce to an empty string, which is not
          // worth a frame.
          if (typeof safe.data === "string" && safe.data === "") return;

          controller.enqueue(encoder.encode(JSON.stringify(safe) + "\n"));
        } catch {
          // Controller may already be closed — ignore
        }
      };

      /** Drives the preview's boot checklist (#254); kept for activation events (#339). */
      let bootHistory: BootHistory = {};
      const sendPhase = (phase: BootPhase) => {
        const at = Date.now();
        bootHistory = recordBootPhase(bootHistory, phase, at);
        send({ type: "phase", phase, at });
      };

      const sendStdout = (data: string) => send({ type: "output", data }, stdoutRedactor);
      const sendStderr = (data: string) => send({ type: "output", data }, stderrRedactor);

      /** Release anything the redactors are holding back. */
      const flushRedactor = () => {
        const tail = stdoutRedactor.flush() + stderrRedactor.flush() + redactor.flush();
        if (tail === "") return;
        try {
          controller.enqueue(
            encoder.encode(JSON.stringify({ type: "output", data: tail }) + "\n"),
          );
        } catch {
          // Stream already closed.
        }
      };

      const isOnConnection = chosen !== null || parsePublicSandboxIdOrNull(resumeSandboxId ?? "")?.account !== undefined;
      /** On a user's account only our own words are shown: E2B's could echo their key. */
      const describeFailure = async (error: unknown): Promise<{ message: string; code: SandboxErrorKind; reason?: string }> => {
        const isOurs = [BootError, RuntimeAdmissionError, DevServerStartError].some((type) => error instanceof type);
        if (isOnConnection && !isOurs) {
          const { error: message, ...failure } = await describeAccountFailure(error, chosen);
          return { message, ...failure };
        }
        return {
          message: error instanceof Error ? error.message : "Unknown error",
          code:
            error instanceof SandboxConfigError
              ? "config"
              : error instanceof SandboxRateLimitError
                ? "rate_limit"
                : "transient",
        };
      };

      let sandbox: Sandbox | null = null;
      /** Started again by a reinstall when no dev server is found running (#486). */
      let devStart: DevStart | undefined;
      const installCmd = setup?.installCommand || DEFAULT_INSTALL_COMMAND;

      // A non-zero exit resolves; the callers report it as an install
      // failure, which the preview offers to fix (#491).
      const runInstall = (target: Sandbox, timeoutMs: number) =>
        target.run(installCmd, {
          cwd: WORK_DIR,
          timeoutMs,
          // Install may run postinstall scripts or a build that needs config.
          envs: { ...toProcessEnv(envEntries), ...BOOT_INSTALL_ENVS },
          onStdout: sendStdout,
          onStderr: sendStderr,
        });

      // The first build boots the preview from its starter while the agent is
      // still writing, so dependencies it adds to package.json later have to be
      // installed here, with the output on this stream (#254).
      let reinstallStartError: DevServerStartError | null = null;
      const reinstall = debounceSerial(async () => {
        reinstallStartError = null;
        if (!sandbox) return;
        send({ type: "output", data: `\npackage.json changed.\n$ ${installCmd}\n` });
        try {
          const target = sandbox;
          const result = await installWithDevServerStopped(
            target,
            // May run past the stream budget, so it is bounded by the close.
            () => runInstall(target, boundedTimeout(INSTALL_TIMEOUT_MS, budget.closeLeft())),
            {
              onStdout: sendStdout,
              onStderr: sendStderr,
            },
            devStart,
          );
          if (result.exitCode !== 0) {
            throw new BootError(`${installCmd} failed with exit code ${result.exitCode}`);
          }
          send({ type: "output", data: "\nDependencies installed.\n" });
        } catch (error) {
          const { message } = await describeFailure(error);
          send({ type: "output", data: `\nError: ${message}\n` });
          if (error instanceof DevServerStartError) {
            reinstallStartError = error;
            send({ type: "error", message, code: "transient" });
          }
        }
      }, REINSTALL_DEBOUNCE_MS);

      /** On the sandbox of an earlier visit: a failure before `ready` starts over on a new one. */
      let isWoken = false;
      let isReady = false;
      /** The sandbox outlives this stream: don't kill or forget it (#492). */
      let handedOff = false;

      try {
        // Name the missing file now rather than leave Vite's overlay to (#190).
        // A saved start command may not need what these two look for, so its own output tells.
        const missing = setup?.devCommand ? [] : missingReferencedFiles(files);
        if (missing.length > 0) {
          throw new BootError(
            `The project's config points at files that don't exist: ${missing.join(", ")}. ` +
              "Ask the agent to create them, or remove the references.",
          );
        }
        const undeclared = setup?.devCommand ? [] : undeclaredPackages(files);
        if (undeclared.length > 0) {
          throw new BootError(
            `The project imports packages missing from package.json: ${undeclared.join(", ")}. ` +
              "Ask the agent to add them to package.json.",
          );
        }
        const plan = bootPlan(
          files.map((file) => file.path),
          setup?.devCommand,
        );
        if (plan === "none") {
          throw new BootError(NOTHING_TO_PREVIEW);
        }

        // --- Boot sandbox ---
        send({ type: "status", status: "booting" });
        sendPhase("create");

        if (resumeSandboxId) {
          send({ type: "output", data: "\nContinuing on the same sandbox...\n" });
          sandbox = await getOwnedSandbox(resumeSandboxId, userId);
          if (!sandbox) throw new BootError("Sandbox not found");
          await stopSandboxCommands(sandbox);
        } else if (pausedId && bootId && projectId && internalKey) {
          send({ type: "output", data: "Waking your last preview...\n" });
          isWoken = true;
          sandbox = await wakePausedPreview({ internalKey, userId, projectId, sandboxId: pausedId, bootId });
          isWoken = sandbox !== null;
        }

        if (sandbox) {
          // Resumed or woken above.
        } else if (chosen) {
          send({ type: "output", data: "Creating sandbox on your E2B account...\n" });
          // The checks before it were slow: a start must be over long before `sweepRemovedConnections` stops waiting for it.
          if (budget.left() <= 0) throw new SandboxAccountError("provider_unreachable");
          // One try, there only. The hour is what lets the cleanup count a sandbox as gone after 70 minutes.
          sandbox = await chosen.provider.create({
            timeoutMs: SANDBOX_TIMEOUT_MS,
            requestTimeoutMs: CREATE_TIMEOUT_MS,
            metadata: projectId ? { userId, projectId } : { userId },
            localHostHeader: true,
          });
          // Before anything of the project's goes in.
          await assertStillConnected(chosen);
        } else {
          send({ type: "output", data: "Creating sandbox...\n" });
          sandbox = await createSandbox({
            timeoutMs: SANDBOX_TIMEOUT_MS,
            // checkBuild finds the project's warm preview by these tags (#465).
            metadata: { userId, ...(projectId && { projectId }), ...(bootId && { [BOOT_ID_TAG]: bootId }) },
            localHostHeader: true,
          }, (notice) => send({ type: "output", data: `${notice}\n` }), providerConfig);
        }

        // --- Admit the secret runtime ---
        //
        // Registered before any value reaches the sandbox, so an env change
        // from here on either refuses admission or marks this boot stale. Before
        // rememberSandbox too: a sync's reinstall runs with the values.
        if (projectId && internalKey && fenceGeneration !== null) {
          await admitSecretRuntime({
            internalKey,
            projectId,
            ownerId: userId,
            sandbox,
            generation: fenceGeneration,
            replacesPreviews: !resumeSandboxId,
          });
        }

        // File syncs reuse this handle instead of reconnecting (#179).
        rememberSandbox(sandbox, userId, reinstall.schedule, async () => {
          await reinstall.idle();
          if (reinstallStartError) throw reinstallStartError;
        });

        send({
          type: "output",
          data: `Sandbox ${sandbox.id} ${resumeSandboxId || isWoken ? "connected" : "created"}.\n`,
        });

        // --- Verify Node.js is available ---
        send({ type: "output", data: "Checking Node.js...\n" });
        const nodeCheck = await runOrThrow(sandbox, "node --version", {
          timeoutMs: 10_000,
        });

        if (nodeCheck.exitCode !== 0) {
          throw new BootError(
            "Node.js is not available in this sandbox. " +
              `stderr: ${nodeCheck.stderr}`
          );
        }

        send({
          type: "output",
          data: `Node ${nodeCheck.stdout.trim()} available.\n\n`,
        });

        // Fail with the reason now rather than with Vite's crash after a full install.
        const incompatibility = nodeIncompatibility(
          nodeCheck.stdout,
          files.find((file) => file.path === "package.json")?.content,
        );
        if (incompatibility) {
          throw new BootError(incompatibility);
        }

        // --- Write project files ---
        sendPhase("files");
        send({ type: "output", data: "Writing project files...\n" });

        await sandbox.writeFiles(projectFileEntries(files));
        if (projectId && internalKey) {
          const { writeProjectBinaries } = await import("@/features/sandbox-preview/server/write-binaries");
          const written = await writeProjectBinaries(sandbox, projectId, internalKey).catch((error) => {
            console.warn("[sandbox] Could not read binary project files", errorLabel(error));
            return [];
          });
          // The client sends the ones that are missing here with its first sync.
          send({ type: "binaries", written });
        }

        send({
          type: "output",
          data: `Wrote ${files.length} file(s) to sandbox.\n\n`,
        });

        // --- Write environment variables ---
        //
        // Before install, because a postinstall script or a build step may read
        // them. Both filenames are written: frameworks disagree about which they
        // load, and `.env.local` takes precedence in Next.js while Vite reads
        // `.env`. Writing both means the app works whichever it expects.
        //
        // Not for a static site: nothing there reads them, and the static
        // server would hand the secrets to anyone requesting /.env (#262).
        if (envEntries.length > 0 && plan !== "static") {
          const dotenv = serialiseDotenv(envEntries);
          await sandbox.writeFiles([{ path: `${WORK_DIR}/.env`, data: dotenv }]);
          await sandbox.writeFiles([{ path: `${WORK_DIR}/.env.local`, data: dotenv }]);

          // Keys only. Naming the values here would print them to the terminal the
          // user is watching, which is exactly what the redactor exists to prevent.
          send({
            type: "output",
            data:
              `Injected ${envEntries.length} environment variable(s): ` +
              `${envEntries.map((e) => e.key).join(", ")}\n\n`,
          });
        } else if (resumeSandboxId) {
          // An earlier boot's files hold values that are no longer the project's.
          await runOrThrow(sandbox, `rm -f ${WORK_DIR}/.env ${WORK_DIR}/.env.local`);
        }

        for (const warning of envWarnings) {
          send({ type: "output", data: `Warning: ${warning}\n` });
        }

        // --- Install dependencies ---
        send({ type: "status", status: "installing" });
        sendPhase("install");

        if (plan === "static") {
          send({
            type: "output",
            data: "No package.json found, serving index.html statically.\n\n",
          });
        } else if (needsInstall(setup, files.map((file) => file.path))) {
          send({ type: "output", data: `$ ${installCmd}\n` });

          // Another package manager could refuse packages that npm installed.
          const readyPackages = setup?.installCommand
            ? null
            : starterPackagesCommand(files.find((file) => file.path === "package.json")?.content);
          // Best effort: without them the install takes longer, that's all.
          if (readyPackages) await sandbox.run(readyPackages, { cwd: WORK_DIR, timeoutMs: SHORT_CALL_MS }).catch(() => {});

          const installResult = await runInstall(
            sandbox,
            boundedTimeout(INSTALL_TIMEOUT_MS, budget.left()),
          );

          // Not the stderr: it was already streamed through the redactor, and
          // the error event's message is not redacted (#491).
          if (installResult.exitCode !== 0) {
            throw new BootError(`${installCmd} failed with exit code ${installResult.exitCode}`);
          }

          send({ type: "output", data: "\nDependencies installed.\n\n" });
        }

        // --- Start dev server directly without hacking configs ---
        const framework = detectFrameworkFromFiles(files);
        const devCmdWithHost =
          plan === "static"
            ? STATIC_SERVE_COMMAND
            : setup?.devCommand || appendHostFlag("npm run dev", framework);
        sendPhase("start");
        
        send({ type: "output", data: `$ ${devCmdWithHost}\n` });

        // Track the port detected from dev server output
        let detectedPort: number | null = null;
        let guardFailed = false;

        devStart = {
          command: devCmdWithHost,
          cwd: WORK_DIR,
          // Project variables first so DEV_SERVER_ENVS wins: HOST/HOSTNAME must
          // stay 0.0.0.0 for E2B port forwarding, and a user variable overriding
          // them would break the preview in a way that looks like a broken app.
          envs: {
            ...toProcessEnv(envEntries),
            ...DEV_SERVER_ENVS,
            // The address a phone loads the app from: Expo only knows the one inside the sandbox.
            ...(framework === "expo" && expoPhoneEnabled() ? { EXPO_PACKAGER_PROXY_URL: await sandbox.previewUrl(PREVIEW_PROXY_PORT) } : {}),
            // A reinstall stops this and starts it again (#486).
            [DEV_COMMAND_ENV]: devCmdWithHost,
          },
        };
        await runDevServer(sandbox, devStart, {
          onStdout: (data) => {
            sendStdout(data);
            if (!detectedPort) {
              detectedPort = parsePortFromOutput(data);
            }
          },
          onStderr: (data) => {
            sendStderr(data);
            guardFailed ||= data.includes(EXPO_GUARD_FAILED);
            if (!detectedPort) {
              detectedPort = parsePortFromOutput(data);
            }
          },
        });

        // Wait for the port to be detected from stdout, or fall back
        // to polling common ports
        send({ type: "output", data: "\nWaiting for dev server...\n" });

        const savedPort = plan === "static" ? undefined : setup?.port ?? (framework === "expo" && !setup?.devCommand ? EXPO_PORT : undefined);
        const localPort = await waitForServerPort(
          sandbox,
          () => detectedPort,
          Math.min(60_000, budget.left()),
          savedPort,
        );

        if (!localPort) {
          throw new BootError(guardFailed ? EXPO_GUARD_FAILED :
            `Could not detect dev server port${savedPort ? ` ${savedPort}` : ""}. ` +
              "Check the terminal output above for errors."
          );
        }

        devStart.readyPort = localPort;

        // Start the proxy to bypass Vite allowedHosts and bind issues
        const proxyPort = await startPreviewProxy(sandbox, localPort);

        const previewUrl = await sandbox.previewUrl(proxyPort);

        // E2B's edge needs a moment to route the newly opened port 4000 to the
        // public domain before the iframe can load it.
        send({ type: "output", data: "\nConfiguring external network routing...\n" });
        // Read, not counted from the create: a resumed boot's sandbox is older than this request.
        const [endAt] = await Promise.all([
          sandbox.info({ requestTimeoutMs: END_READ_TIMEOUT_MS }).then((info) => info.endAt.getTime()).catch(() => undefined),
          waitForPublicUrl(previewUrl),
        ]);

        send({ type: "output", data: "\nPreview server ready\n" });
        send({ type: "status", status: "running" });
        sendPhase("ready");
        if (projectId && internalKey) void recordSandboxRunning(internalKey, projectId, bootHistory);
        if (projectId && internalKey && setup) void recordSetupWorked(internalKey, projectId, setup);
        send({
          type: "ready",
          sandboxId: clientSandboxId(sandbox, isMultiProvider(providerConfig)),
          previewUrl,
          endsInMs: endAt && endAt - Date.now(),
          ...(bootId && { bootId }),
        });
        isReady = true;

        // The client gave up before it could know the sandbox, so nothing else
        // would kill it.
        if (request.signal.aborted) {
          // If already aborted, short-circuit and throw so finally kills the sandbox
          throw new BootError("Client aborted request");
        }

        // Keep streaming dev server logs until the client disconnects or the
        // budget runs out. Either way the sandbox keeps running: the client
        // has its id and kills it with DELETE when the preview closes (#492).
        const closed = new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, Math.max(0, budget.left()));
          request.signal.addEventListener("abort", () => {
            clearTimeout(timer);
            resolve();
          });
        });
        // Expo's bundler can outgrow a small sandbox and be killed mid-bundle: say so, not a blank page.
        const gone = framework === "expo" && await Promise.race([
          closed,
          devServerGone(sandbox, localPort, () => request.signal.aborted || budget.left() <= 0),
        ]);
        if (gone === true) throw new BootError("The app's server stopped, most likely because it ran out of memory. Restart the preview to try again.");
        await closed;

        // Syncs keep going through the serial queue until it drains, so a
        // PATCH install can't overlap one from here. Then they install through PATCH.
        handedOff = true;
        const booted = sandbox;
        await reinstall.flush(() => rememberSandbox(booted, userId));
        send({
          type: "output",
          data: "\nLog stream closed to stay within the server time limit. The preview keeps running.\n",
        });
      } catch (error) {
        // Out of time, not broken: the client boots again on this sandbox.
        // Never after a refused admission or on a removed account: that sandbox must be killed.
        if (
          sandbox &&
          !handedOff &&
          !request.signal.aborted &&
          budget.left() <= 0 &&
          !(error instanceof RuntimeAdmissionError || error instanceof SandboxAccountError)
        ) {
          handedOff = true;
          rememberSandbox(sandbox, userId);
          send({ type: "resume", sandboxId: clientSandboxId(sandbox, isMultiProvider(providerConfig)), ...(bootId && { bootId }) });
          return;
        }

        // A refused admission is about the project, not the woken sandbox: a new one would be refused too.
        const isRetry = isWoken && !isReady && !(error instanceof RuntimeAdmissionError);
        if (isRetry) {
          console.warn("[sandbox] Could not wake a paused preview", errorLabel(error));
          send({ type: "output", data: "\nStarting a new preview instead...\n" });
        } else {
          const failure = await describeFailure(error);
          send({ type: "output", data: `\nError: ${failure.message}\n` });
          // The client stops reading at the error event, so held-back output goes first.
          flushRedactor();
          send({ type: "error", ...failure });
        }

        // Kill sandbox on error to free up the slot
        if (sandbox) {
          try {
            await sandbox.kill(sandbox.account === undefined ? undefined : { requestTimeoutMs: KILL_TIMEOUT_MS });
          } catch {
            // Best-effort cleanup
            await retryKillLater(sandbox);
          }
        }
        // After the kill, so the next boot doesn't find it running.
        if (isRetry) {
          flushRedactor();
          send({ type: "retry" });
        }
      } finally {
        reinstall.cancel();
        if (sandbox && !handedOff) {
          forgetSandbox(toPublicSandboxId(sandbox));
        }

        // Release any output the redactor is holding back, otherwise the last
        // partial line would never reach the terminal.
        flushRedactor();
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

/** Marks responses that came from our own port-4000 proxy, not a provider edge. */
const PREVIEW_PROXY_HEADER = "x-preview-proxy";

/**
 * Poll the public preview URL until the provider routes it, up to `maxWaitMs`.
 * Before that the edge answers 5xx or 404; any answer from our proxy counts.
 * It returns on the first good answer, so a fast provider (E2B) waits no longer.
 * The default leaves room for slower edges (Blaxel's first 200 took ~3.6s, #929).
 */
async function waitForPublicUrl(url: string, maxWaitMs = 10_000): Promise<void> {
  const deadline = Date.now() + maxWaitMs;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, {
        // The app's code writes this answer, so a redirect counts as the answer
        // (3xx: the server is up) and our server never goes where it points.
        redirect: "manual",
        signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
      });
      await response.body?.cancel();
      if (
        response.headers.has(PREVIEW_PROXY_HEADER) ||
        (response.status < 500 && response.status !== 404)
      ) {
        return;
      }
    } catch {
      // Not reachable yet, or the attempt ran out of time.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/**
 * Run a native Node.js reverse proxy inside the sandbox that listens on 0.0.0.0
 * and forwards traffic to 127.0.0.1, rewriting the Host header.
 * This completely avoids the Vite `allowedHosts` block and requires ZERO changes
 * to the user's config files or package.json!
 */
async function startPreviewProxy(sandbox: Sandbox, targetPort: number): Promise<number> {
  const proxyPort = PREVIEW_PROXY_PORT;
  const proxyCode = `
const http = require('http');
const net = require('net');
const { Transform, pipeline } = require('stream');

process.on('uncaughtException', (err) => console.error('E2B Proxy Uncaught Exception:', err));
process.on('unhandledRejection', (reason) => console.error('E2B Proxy Unhandled Rejection:', reason));

const TARGET_PORT = parseInt(process.env.TARGET_PORT || "${targetPort}", 10);
const PROXY_PORT = parseInt(process.env.PROXY_PORT || "${proxyPort}", 10);
const BRIDGE = ${JSON.stringify(PREVIEW_BRIDGE_SCRIPT)};
const createBridgeInjector = ${String(createBridgeInjector)};
const rewriteProxyHeaders = ${String(rewriteProxyHeaders)};
const shouldInjectBridge = ${String(shouldInjectBridge)};

const server = http.createServer((req, res) => {
  const options = {
    hostname: 'localhost', // use localhost to support both IPv4 and IPv6 bindings
    port: TARGET_PORT,
    path: req.url,
    method: req.method,
    headers: rewriteProxyHeaders(req.headers, TARGET_PORT),
  };
  // Plain HTML from the dev server, so the error bridge can go in (#223).
  delete options.headers['accept-encoding'];

  const proxyReq = http.request(options, (proxyRes) => {
    const headers = Object.assign({}, proxyRes.headers);
    // Only the dev server's own answers are marked, not the 502 below.
    headers[${JSON.stringify(PREVIEW_PROXY_HEADER)}] = '1';
    const isPage = shouldInjectBridge(req.method, proxyRes.statusCode, headers);
    if (!isPage) {
      res.writeHead(proxyRes.statusCode, headers);
      proxyRes.pipe(res, { end: true });
      return;
    }
    delete headers['content-length'];
    delete headers['transfer-encoding'];
    res.writeHead(proxyRes.statusCode, headers);
    const injector = createBridgeInjector(BRIDGE);
    pipeline(proxyRes, new Transform({
      transform(chunk, encoding, callback) {
        for (const part of injector.push(chunk)) this.push(part);
        callback();
      },
      flush(callback) {
        for (const part of injector.flush()) this.push(part);
        callback();
      },
    }), res, (err) => {
      if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
        console.error('E2B Proxy Response Error:', err);
      }
    });
  });

  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502);
      res.end('E2B Proxy Error: ' + err.message);
    } else {
      res.end();
    }
  });

  req.on('error', (err) => {
    console.error('E2B Proxy Client Request Error:', err);
  });

  req.pipe(proxyReq, { end: true });
});

server.on('clientError', (err, socket) => {
  if (err.code === 'ECONNRESET' || !socket.writable) return;
  socket.end('HTTP/1.1 400 Bad Request\\r\\n\\r\\n');
});

server.on('upgrade', (req, socket, head) => {
  const options = {
    port: TARGET_PORT,
    host: 'localhost',
  };

  const proxySocket = net.connect(options, () => {
    const rewritten = rewriteProxyHeaders(req.headers, TARGET_PORT);
    const headers = Object.keys(rewritten).map(k => {
      return \`\${k}: \${rewritten[k]}\`;
    });
    const reqStr = \`\${req.method} \${req.url} HTTP/\${req.httpVersion}\\r\\n\` + headers.join('\\r\\n') + '\\r\\n\\r\\n';
    proxySocket.write(reqStr);
    proxySocket.write(head);
    socket.pipe(proxySocket);
    proxySocket.pipe(socket);
  });

  proxySocket.on('error', () => {
    if (!socket.destroyed) socket.end();
  });
  socket.on('error', () => {
    if (!proxySocket.destroyed) proxySocket.end();
  });
});

server.listen(PROXY_PORT, '0.0.0.0', () => {
  console.log(\`E2B Proxy: 0.0.0.0:\${PROXY_PORT} -> localhost:\${TARGET_PORT}\`);
});
  `;

  await sandbox.writeFiles([{ path: PROXY_SCRIPT_PATH, data: proxyCode }]);
  
  // In the background with no time limit, so the provider doesn't stop the proxy.
  await sandbox.start(`node ${PROXY_SCRIPT_PATH}`, {
    // Also listed with the process, so checkBuild can tell whether the dev server is still up.
    envs: { [PROXY_TARGET_ENV]: String(targetPort) },
  });

  // Not bound yet: the caller polls its public URL until it answers (`waitForPublicUrl`).
  return proxyPort;
}
