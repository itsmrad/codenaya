import { useAuth } from "@clerk/expo";
import { fetch } from "expo/fetch";
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { API_URL } from "./env";
import { authHeaders } from "./http";
import { previewEnd } from "./preview-end";
import { BOOT_OUT_OF_TIME, type BootPhase, afterBootStream, buildFlatFileList, getChangedFiles, getRemovedPaths, isBootPhase } from "./shared";

export type SandboxStatus = "idle" | "booting" | "installing" | "running" | "ended" | "error";

/** How often an open project asks whether its preview still runs. Asking does not extend it. */
const CHECK_MS = 60_000;

const NETWORK_ERROR = "Couldn't reach the preview sandbox. Check your connection and retry.";

/**
 * The web's useSandbox (src/features/sandbox-preview/hooks/use-sandbox.ts) on
 * the phone: once enabled, boots an E2B sandbox through /api/sandbox and reads
 * its NDJSON progress, sends file edits to the running sandbox, and kills it
 * when disabled or unmounted. expo/fetch, because RN's fetch can't stream.
 * ponytail: no terminal output or compile-error banner yet; both come from the
 * stream's "output" events if the app needs them.
 */
export function useSandbox({
  projectId,
  files,
  enabled,
  settings,
}: {
  projectId: Id<"projects">;
  files: Doc<"files">[] | undefined;
  enabled: boolean;
  settings?: { installCommand?: string; devCommand?: string };
}) {
  const { getToken } = useAuth();
  const [status, setStatus] = useState<SandboxStatus>("idle");
  const [phase, setPhase] = useState<BootPhase | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restartKey, setRestartKey] = useState(0);
  /** Stopped by the user: the sandbox is killed and stays down until started again. */
  const [stopped, setStopped] = useState(false);
  const sandboxId = useRef<string | null>(null);
  /**
   * Path → content the sandbox already has, so a sync sends only real edits.
   * Undefined after a failed sync, so the next one sends it again.
   */
  const synced = useRef(new Map<string, string | undefined>());
  const syncing = useRef(Promise.resolve());

  const call = async (path: string, method: string, body?: unknown, signal?: AbortSignal) =>
    fetch(`${API_URL}${path}`, {
      method,
      headers: await authHeaders(getToken),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });

  /** The server says sandbox `id` is over. It stays so until the user starts another. */
  const endIfOver = async (id: string, response: { status: number; json: () => Promise<unknown> }) => {
    const over = previewEnd(response.status, (await response.json().catch(() => null)) as Parameters<typeof previewEnd>[1]);
    if (!over || sandboxId.current !== id) return;
    sandboxId.current = null;
    setPreviewUrl(null);
    setError(over);
    setStatus("ended");
  };

  const canBoot = enabled && !stopped && Boolean(files?.length);

  // Boots once per enable or restart; edits after that go through the sync below.
  useEffect(() => {
    if (!canBoot || !files) return;
    const abort = new AbortController();
    let ready = false;

    const boot = async () => {
      setStatus("booting");
      setPhase(null);
      setPreviewUrl(null);
      setError(null);
      const flat = buildFlatFileList(files);
      synced.current = new Map<string, string | undefined>(flat.map((file) => [file.path, file.content]));

      // A boot that runs out of server time continues on the same sandbox (#492).
      let resumeSandboxId: string | undefined;
      for (let resumes = 0; ; resumes++) {
        const response = await call("/api/sandbox", "POST", { files: flat, settings, projectId, resumeSandboxId }, abort.signal);
        resumeSandboxId = undefined;
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error || `Failed to create sandbox (${response.status})`);
        }
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            let event;
            try {
              event = JSON.parse(line);
            } catch {
              continue;
            }
            if (event.type === "status") setStatus(event.status);
            else if (event.type === "phase" && isBootPhase(event.phase)) setPhase(event.phase);
            else if (event.type === "ready") {
              ready = true;
              sandboxId.current = event.sandboxId;
              setPreviewUrl(event.previewUrl);
              setStatus("running");
            } else if (event.type === "resume") {
              resumeSandboxId = event.sandboxId;
              // So a restart or unmount still kills it between requests.
              sandboxId.current = event.sandboxId;
            } else if (event.type === "error") throw new Error(event.message);
          }
        }
        const next = afterBootStream({ ready, resumeSandboxId, resumes });
        if (next === "done") return;
        if (next === "failed") throw new Error(BOOT_OUT_OF_TIME);
      }
    };

    boot().catch((caught: unknown) => {
      // Aborted by cleanup, or the log stream dropped after ready: the preview still runs.
      if (abort.signal.aborted || ready) return;
      setError(caught instanceof TypeError ? NETWORK_ERROR : caught instanceof Error ? caught.message : "Unknown error");
      setStatus("error");
    });

    return () => {
      abort.abort();
      const id = sandboxId.current;
      sandboxId.current = null;
      setStatus("idle");
      if (id) call(`/api/sandbox/${id}`, "DELETE").catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- files and settings are read at boot only
  }, [canBoot, restartKey]);

  // Edits reach the running sandbox, batched and in order, as on the web.
  useEffect(() => {
    const id = sandboxId.current;
    if (!id || !files || status !== "running") return;
    const timer = setTimeout(() => {
      syncing.current = syncing.current.then(async () => {
        if (sandboxId.current !== id) return;
        // Compared after earlier syncs finish, so none is recorded before the server confirms it.
        const flat = buildFlatFileList(files);
        const changed = getChangedFiles(flat, synced.current);
        const removed = getRemovedPaths(flat, synced.current);
        if (changed.length === 0 && removed.length === 0) return;
        const ok = await call(`/api/sandbox/${id}`, "PATCH", {
          files: changed,
          removed: removed.length > 0 ? removed : undefined,
          installCommand: settings?.installCommand,
        }).then(
          async (response) => {
            if (!response.ok) await endIfOver(id, response);
            return response.ok;
          },
          () => false,
        );
        if (sandboxId.current !== id) return;
        for (const file of changed) synced.current.set(file.path, ok ? file.content : undefined);
        for (const path of removed) {
          if (ok) synced.current.delete(path);
          else synced.current.set(path, undefined);
        }
      });
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `call` only reads the latest token
  }, [files, status, settings?.installCommand]);

  // A preview ends on its own after a while: notice it without an edit, and on coming back to the app.
  useEffect(() => {
    if (status !== "running") return;
    const check = () => {
      const id = sandboxId.current;
      if (id && AppState.currentState === "active")
        call(`/api/sandbox/${id}`, "GET").then((response) => endIfOver(id, response)).catch(() => undefined);
    };
    const timer = setInterval(check, CHECK_MS);
    const app = AppState.addEventListener("change", check);
    return () => {
      clearInterval(timer);
      app.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `call` only reads the latest token
  }, [status]);

  return {
    status,
    phase,
    previewUrl,
    error,
    stopped,
    stop: () => setStopped(true),
    start: () => setStopped(false),
    restart: () => {
      setStopped(false);
      setRestartKey((key) => key + 1);
    },
  };
}
