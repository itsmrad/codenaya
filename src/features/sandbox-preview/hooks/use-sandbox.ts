import { useCallback, useEffect, useRef, useState } from "react";
import type { EsbuildRecoveryStatus } from "../utils/esbuild-recovery";

import {
  buildBinaryFileList,
  buildFlatFileList,
  getChangedFiles,
  getRemovedPaths,
} from "@/features/sandbox-preview/utils/file-tree";
import {
  isBootPhase,
  recordBootPhase,
  type BootHistory,
  type BootPhase,
} from "@/features/sandbox-preview/utils/boot-phase";
import {
  createBuildErrorDetector,
  isHmrSuccess,
  mergeAppError,
  readInstallFailure,
  type AppError,
} from "@/features/sandbox-preview/utils/app-error";
import {
  SANDBOX_GONE,
  classifySandboxError,
  type SandboxErrorKind,
} from "@/features/sandbox-preview/utils/sandbox-error";
import {
  BOOT_OUT_OF_TIME,
  afterBootStream,
} from "@/features/sandbox-preview/utils/boot-stream-end";

import { bootPlan, type BootPlan } from "@/features/sandbox-preview/utils/boot-plan";
import { detectFrameworkFromFiles } from "@/features/sandbox-preview/utils/dev-command";

import { Id, Doc } from "../../../../convex/_generated/dataModel";

const NETWORK_ERROR_MESSAGE =
  "Couldn't reach the preview sandbox. Check your connection and retry.";

/** Longer than the server gives a check; without it a request that hangs would block every later one. */
const CHECK_TIMEOUT_MS = 20_000;

class SandboxStartError extends Error {
  constructor(
    message: string,
    readonly kind: SandboxErrorKind,
  ) {
    super(message);
  }
}

interface UseSandboxProps {
  files?: Doc<"files">[];
  enabled: boolean;
  /**
   * When set, the project's environment variables are injected into the sandbox.
   * Optional so the hook still works for a preview with no project context.
   */
  projectId?: Id<"projects">;
}

export const useSandbox = ({
  files,
  enabled,
  projectId,
}: UseSandboxProps) => {
  const [status, setStatus] = useState<
    "idle" | "booting" | "installing" | "running" | "ended" | "error"
  >("idle");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [sandboxId, setSandboxId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<SandboxErrorKind | null>(null);
  const [restartKey, setRestartKey] = useState(0);
  const [terminalOutput, setTerminalOutput] = useState("");
  /** A compile error the dev server printed after boot (#223). */
  const [appError, setAppError] = useState<AppError | null>(null);
  // Snapshot acknowledged by the sandbox, including an awaited PATCH reinstall.
  const [syncedFiles, setSyncedFiles] = useState<Doc<"files">[] | undefined>();
  const [buildErrors] = useState(createBuildErrorDetector);
  const [bootHistory, setBootHistory] = useState<BootHistory>({});
  const [phase, setPhase] = useState<BootPhase | null>(null);
  /** When the sandbox reaches its time limit, by this browser's clock; null when the server didn't say. */
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  const [prevEnabled, setPrevEnabled] = useState(enabled);

  // Reset preview state as soon as the preview is disabled
  if (enabled !== prevEnabled) {
    setPrevEnabled(enabled);
    if (!enabled) {
      setStatus("idle");
      setPreviewUrl(null);
      setSandboxId(null);
      setError(null);
      setErrorKind(null);
      setAppError(null);
      setPhase(null);
      setBootHistory({});
    }
  }

  const sandboxIdRef = useRef<string | null>(null);
  /** The boot this preview came from, when the server can pause it: its leave names it (#361). */
  const bootIdRef = useRef<string | null>(null);
  /** The next boot is a Restart's, which wants a new sandbox. */
  const isFreshRef = useRef(false);
  const hasStartedRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  /** The boot whose check is in flight: at most one at a time. */
  const checkingRef = useRef<AbortSignal | null>(null);
  const syncPromiseRef = useRef<Promise<void>>(Promise.resolve());
  // Runs a debounced or retrying file sync now, so recovery can queue behind it (#776).
  const flushSyncRef = useRef<(() => void) | null>(null);
  /**
   * Path → content the sandbox already has, so a sync only sends real edits.
   * Undefined after a failed sync: the write or removal may or may not have landed.
   */
  const syncedContentRef = useRef(new Map<string, string | undefined>());
  const bootFrameworkRef = useRef<ReturnType<typeof detectFrameworkFromFiles>>(null);
  const bootPlanRef = useRef<BootPlan | null>(null);

  /**
   * Kill the current sandbox. Uses fetch with keepalive for reliability
   * during page unload, and falls back to sendBeacon.
   */
  const killSandbox = useCallback(async (sandboxId: string, query = "") => {
    try {
      await fetch(`/api/sandbox/${sandboxId}${query}`, {
        method: "DELETE",
        keepalive: true,
      });
    } catch {
      // Best-effort — sandbox will auto-expire after 1 hour anyway
    }
  }, []);

  /** The owner leaves the preview: the server pauses it where it can, else kills it. */
  const leaveSandbox = useCallback(
    (sandboxId: string) => killSandbox(sandboxId, bootIdRef.current ? `?leave=${bootIdRef.current}` : ""),
    [killSandbox],
  );

  /**
   * Boot the sandbox: create, write files, install, start dev server.
   * Reads the NDJSON stream for real-time terminal output.
   */
  useEffect(() => {
    if (!enabled || !files || files.length === 0 || hasStartedRef.current) {
      return;
    }

    hasStartedRef.current = true;

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    const start = async () => {
      let ready = false;
      try {
        buildErrors.reset();
        setStatus("booting");
        setError(null);
        setTerminalOutput("");
        setPhase(null);
        setBootHistory({});

        const flatFiles = buildFlatFileList(files);
        bootFrameworkRef.current = detectFrameworkFromFiles(flatFiles);
        bootPlanRef.current = bootPlan(flatFiles.map((file) => file.path));
        syncedContentRef.current = new Map<string, string | undefined>(
          flatFiles.map((file) => [file.path, file.content]),
        );
        const bootBinaries = buildBinaryFileList(files);
        // Not there until the boot says so; the first sync sends what it left out.
        for (const file of bootBinaries) syncedContentRef.current.set(file.path, undefined);

        // A boot that runs out of server time continues on the same sandbox (#492).
        let resumeSandboxId: string | undefined;
        let shouldRetry = false;
        const fresh = isFreshRef.current || undefined;
        isFreshRef.current = false;
        bootIdRef.current = null;
        for (let resumes = 0; ; resumes++) {
          const response = await fetch("/api/sandbox", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              files: flatFiles,
              projectId,
              resumeSandboxId,
              fresh,
            }),
            signal: abortController.signal,
          });
          resumeSandboxId = undefined;
          shouldRetry = false;

          if (!response.ok) {
            const errorBody = await response.json().catch(() => null);
            throw new SandboxStartError(
              errorBody?.error || (response.status === 413
                // The host's own answer: it takes no request over 4.5 MB.
                ? "This project has too much text for a cloud preview, which takes about 4 MB. Remove large or generated text files, then try again."
                : `Failed to create sandbox (${response.status})`),
              classifySandboxError({
                code: errorBody?.code,
                status: response.status,
              }),
            );
          }

          // Parse NDJSON stream
          const reader = response.body?.getReader();
          if (!reader) throw new Error("No response stream");

          const decoder = new TextDecoder();
          let buffer = "";

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });

            // Process complete lines
            const lines = buffer.split("\n");
            buffer = lines.pop() || ""; // Keep incomplete line in buffer

            for (const line of lines) {
              if (!line.trim()) continue;

              try {
                const event = JSON.parse(line);

                switch (event.type) {
                  case "status":
                    setStatus(event.status);
                    break;
                  case "output": {
                    setTerminalOutput((prev) => prev + event.data);
                    if (isHmrSuccess(event.data)) {
                      setAppError(null);
                      buildErrors.reset();
                    }
                    const buildError = buildErrors.push(event.data);
                    if (buildError) setAppError((prev) => mergeAppError(prev, buildError));
                    break;
                  }
                  case "binaries":
                    for (const file of bootBinaries) {
                      if (event.written.includes(file.path)) syncedContentRef.current.set(file.path, file.url);
                    }
                    break;
                  case "phase":
                    if (isBootPhase(event.phase)) {
                      setPhase(event.phase);
                      setBootHistory((history) => recordBootPhase(history, event.phase, event.at));
                    }
                    break;
                  case "ready":
                    ready = true;
                    sandboxIdRef.current = event.sandboxId;
                    // A boot that went on on its sandbox keeps the id it already has.
                    bootIdRef.current = event.bootId ?? bootIdRef.current;
                    setSandboxId(event.sandboxId);
                    setPreviewUrl(event.previewUrl);
                    setEndsAt(typeof event.endsInMs === "number" ? Date.now() + event.endsInMs : null);
                    setStatus("running");
                    break;
                  case "resume":
                    resumeSandboxId = event.sandboxId;
                    // So unmount and restart still kill it between requests.
                    sandboxIdRef.current = event.sandboxId;
                    bootIdRef.current = event.bootId ?? bootIdRef.current;
                    break;
                  case "retry":
                    shouldRetry = true;
                    break;
                  case "error":
                    if (ready) {
                      setError(event.message);
                      setErrorKind(classifySandboxError({ code: event.code }));
                      setStatus("error");
                      break;
                    }
                    throw new SandboxStartError(
                      event.message,
                      classifySandboxError({ code: event.code }),
                    );
                }
              } catch (parseError) {
                // If it's a re-thrown error from "error" event, propagate it
                if (parseError instanceof Error && parseError.message !== line) {
                  throw parseError;
                }
                // Otherwise skip malformed JSON line
              }
            }
          }

          const next = afterBootStream({ ready, resumeSandboxId, shouldRetry, resumes });
          if (next === "done") return;
          if (next === "failed") {
            throw new SandboxStartError(BOOT_OUT_OF_TIME, "transient");
          }
        }
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
        // The log stream dropped after boot; the preview itself still runs (#492).
        if (ready) {
          setTerminalOutput((prev) => prev + "\nLog stream disconnected. The preview keeps running.\n");
          return;
        }

        setError(
          // fetch and stream reads reject with a bare TypeError ("Failed to
          // fetch", "network error") when the connection drops.
          error instanceof TypeError
            ? NETWORK_ERROR_MESSAGE
            : error instanceof Error
              ? error.message
              : "Unknown error",
        );
        setErrorKind(
          error instanceof SandboxStartError ? error.kind : "transient",
        );
        setStatus("error");
      }
    };

    start();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    enabled,
    files,
    restartKey,
  ]);

  // Restart: kill existing sandbox and trigger a fresh boot
  const restart = useCallback(() => {
    const sandboxId = sandboxIdRef.current;
    if (sandboxId) {
      killSandbox(sandboxId);
      sandboxIdRef.current = null;
    }

    abortControllerRef.current?.abort();
    abortControllerRef.current = null;

    isFreshRef.current = true;
    hasStartedRef.current = false;
    setStatus("idle");
    setPreviewUrl(null);
    setSandboxId(null);
    setError(null);
    setErrorKind(null);
    setAppError(null);
    buildErrors.reset();
    setTerminalOutput("");
    setPhase(null);
    setBootHistory({});
    setRestartKey((k) => k + 1);
  }, [killSandbox, buildErrors]);

  /** The provider no longer has the sandbox. Only the user starts another: two open tabs would stop each other's in a loop. */
  const markEnded = useCallback(() => {
    // Also drops the answers still under way: this preview's syncs, checks and log stream.
    abortControllerRef.current?.abort();
    setStatus("ended");
    setEndedAt(Date.now());
    setPreviewUrl(null);
    setSandboxId(null);
    setError(null);
    setErrorKind(null);
    setAppError(null);
    buildErrors.reset();
  }, [buildErrors]);

  /** Asks whether the running preview is still there. Any answer but a clear one changes nothing. */
  const checkRunning = useCallback(async () => {
    const sandboxId = sandboxIdRef.current;
    const signal = abortControllerRef.current?.signal;
    if (status !== "running" || !sandboxId || !signal || signal.aborted || checkingRef.current === signal) return;
    checkingRef.current = signal;
    try {
      const response = await fetch(`/api/sandbox/${sandboxId}`, {
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
      });
      const body = await response.json();
      // A restart or unmount since then: the answer is about the old sandbox.
      if (signal.aborted) return;
      if (response.status === 404 && body?.code === SANDBOX_GONE) markEnded();
      // Connecting to a sandbox can extend it, so its end may have moved.
      else if (response.ok && typeof body?.endsInMs === "number") setEndsAt(Date.now() + body.endsInMs);
    } catch {
      // Unknown: offline, a timeout or no JSON.
    } finally {
      if (checkingRef.current === signal) checkingRef.current = null;
    }
  }, [status, markEnded]);

  // No polling: at its known end, and when the tab is shown again. The view asks when the frame loads again.
  useEffect(() => {
    if (status !== "running" || endsAt === null) return;
    const timer = setTimeout(checkRunning, Math.max(0, endsAt - Date.now()));
    return () => clearTimeout(timer);
  }, [status, endsAt, checkRunning]);
  useEffect(() => {
    if (status !== "running") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkRunning();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [status, checkRunning]);

  // Sync file changes to the running sandbox (hot-reload)
  useEffect(() => {
    const sandboxId = sandboxIdRef.current;
    const signal = abortControllerRef.current?.signal;
    if (!enabled || !sandboxId || !files || status !== "running" || !signal) return;

    let cancelled = false;
    let failures = 0;
    let timeoutId: ReturnType<typeof setTimeout>;
    const isCurrent = () => !signal.aborted && sandboxIdRef.current === sandboxId;

    let pending = false;
    const schedule = (delay: number) => {
      pending = true;
      timeoutId = setTimeout(sync, delay);
    };
    const sync = () => {
      pending = false;
      // Calculate the diff after earlier writes finish, so a queued edit cannot
      // mistake an unacknowledged write for content the sandbox already has.
      syncPromiseRef.current = syncPromiseRef.current.then(async () => {
        if (cancelled || !isCurrent()) return;
        const flatFiles = buildFlatFileList(files);
        const framework = detectFrameworkFromFiles(flatFiles);
        // Reinstall copies the old dev command/env and leaves the proxy on its
        // original port. Reuse Restart so both are recomputed for the new app.
        // Likewise a static site that became an npm project.
        const becameNpm = bootPlanRef.current === "static" && bootPlan(flatFiles.map((file) => file.path)) === "npm";
        if (becameNpm || (framework && framework !== bootFrameworkRef.current)) {
          restart();
          return;
        }
        const changedFiles = getChangedFiles(flatFiles, syncedContentRef.current);
        const binaries = buildBinaryFileList(files);
        const changedBinaries = binaries.filter((file) => syncedContentRef.current.get(file.path) !== file.url);
        const removed = getRemovedPaths([...flatFiles, ...binaries], syncedContentRef.current);
        if (changedFiles.length === 0 && removed.length === 0 && changedBinaries.length === 0) {
          setSyncedFiles(files);
          return;
        }

        // The dev server reports the error again if this edit doesn't fix it.
        setAppError(null);
        buildErrors.reset();
        try {
          const response = await fetch(`/api/sandbox/${sandboxId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              files: changedFiles,
              removed: removed.length > 0 ? removed : undefined,
              ...(changedBinaries.length > 0 && { binaries: changedBinaries.map((file) => file.path), projectId }),
            }),
            signal,
          });
          const body = await response.json().catch(() => null);
          if (body?.code === "dev_server_unavailable" && isCurrent()) {
            setError(body.error);
            setErrorKind("transient");
            setStatus("error");
            return;
          }
          if (response.status === 404 && body?.code === SANDBOX_GONE && isCurrent()) return markEnded();
          if (!response.ok) throw new Error("File sync failed");
          if (!isCurrent()) return;
          // Acknowledge exactly the sent snapshot, never files edited in flight.
          for (const file of changedFiles) {
            syncedContentRef.current.set(file.path, file.content);
          }
          for (const path of removed) syncedContentRef.current.delete(path);
          // One that didn't arrive stays unsynced, so the next sync sends it again.
          const written = new Set<string>(body?.writtenBinaries);
          for (const file of changedBinaries) {
            syncedContentRef.current.set(file.path, written.has(file.path) ? file.url : undefined);
          }
          const missing = changedBinaries.filter((file) => !written.has(file.path));
          if (missing.length > 0) {
            const paths = missing.map((file) => file.path).join(", ");
            setTerminalOutput((prev) => `${prev}\nCould not copy to the preview: ${paths}. The next change tries again.\n`);
          }

          // After the boot stream ends, a failed reinstall reaches only this (#497).
          const failure = readInstallFailure(body, "npm install");
          // Not `cancelled`: edits during a slow reinstall must not hide its failure.
          if (!isCurrent()) return;
          setSyncedFiles(files);
          if (!failure) return;
          setTerminalOutput((prev) => `${prev}\npackage.json changed.\n${failure.output}`);
          const { error } = failure;
          if (error) setAppError((prev) => mergeAppError(prev, error));
        } catch {
          // The sync may have landed anyway, so a revert or a re-created file must
          // still be sent, and an unacknowledged removal sent again.
          if (sandboxIdRef.current === sandboxId) {
            for (const path of [...[...changedFiles, ...changedBinaries].map((file) => file.path), ...removed]) {
              syncedContentRef.current.set(path, undefined);
            }
          }
          if (cancelled || !isCurrent()) return;
          if (failures < 3) {
            schedule(1_000 * 2 ** failures++);
          } else {
            setError("Couldn't sync preview files. Restart the preview to retry.");
            setErrorKind("transient");
            setStatus("error");
          }
        }
      });
    };
    // Debounce rapid file generations; a new files snapshot cancels old retries.
    schedule(300);
    flushSyncRef.current = () => {
      if (!pending) return;
      clearTimeout(timeoutId);
      sync();
    };
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
      flushSyncRef.current = null;
    };
  }, [enabled, files, projectId, status, buildErrors, restart, markEnded]);

  // Cleanup sandbox on unmount or when disabled
  useEffect(() => {
    if (!enabled) {
      hasStartedRef.current = false;

      // Kill sandbox if one exists
      const sandboxId = sandboxIdRef.current;
      if (sandboxId) {
        leaveSandbox(sandboxId);
        sandboxIdRef.current = null;
      }

      // Abort any in-flight stream
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    }
  }, [enabled, leaveSandbox]);

  // Kill sandbox on page unload (tab close / navigation)
  useEffect(() => {
    const handleBeforeUnload = () => {
      const sandboxId = sandboxIdRef.current;
      if (sandboxId) {
        // sendBeacon is the most reliable way to fire during unload
        const leave = bootIdRef.current ? `&leave=${bootIdRef.current}` : "";
        navigator.sendBeacon(`/api/sandbox/${sandboxId}?_method=DELETE${leave}`);
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);

      // Also kill on component unmount
      const sandboxId = sandboxIdRef.current;
      if (sandboxId) {
        leaveSandbox(sandboxId);
        sandboxIdRef.current = null;
      }

      abortControllerRef.current?.abort();
      // Let a remount (React Strict Mode in dev) boot again instead of waiting
      // forever on the stream this cleanup just aborted.
      hasStartedRef.current = false;
    };
  }, [leaveSandbox]);

  // Source/package syncs finish first, so this tab cannot restart during its install (#776).
  const recoverDevServer = useCallback(() => {
    const sandboxId = sandboxIdRef.current;
    flushSyncRef.current?.();
    const recovery = syncPromiseRef.current.then(async (): Promise<EsbuildRecoveryStatus> => {
      const signal = abortControllerRef.current?.signal;
      if (!sandboxId || !signal || signal.aborted || sandboxIdRef.current !== sandboxId) return "unavailable";
      const response = await fetch(`/api/sandbox/${sandboxId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "recover-esbuild" }),
        signal,
      });
      if (!response.ok) throw new Error("Preview recovery failed");
      const { status } = await response.json();
      if (!["restarted", "busy", "limited", "unavailable"].includes(status)) throw new Error("Invalid recovery response");
      if (status === "restarted" && !signal.aborted && sandboxIdRef.current === sandboxId) {
        buildErrors.reset();
        setAppError(null);
        setTerminalOutput((prev) => `${prev}\nPreview dev server recovered automatically.\n`);
      }
      return status;
    });
    // A failed recovery must not block later file syncs.
    syncPromiseRef.current = recovery.then(() => {}, () => {});
    return recovery;
  }, [buildErrors]);

  return {
    sandboxId,
    recoverDevServer,
    checkRunning,
    status,
    /** With status "ended": it ran until its time limit, rather than being stopped early. */
    endedByTime: endsAt !== null && endedAt !== null && endedAt >= endsAt,
    previewUrl,
    error,
    errorKind,
    appError,
    syncedFiles,
    restart,
    terminalOutput,
    phase,
    bootHistory,
  };
};
