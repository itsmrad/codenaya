import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { KILL_TIMEOUT_MS } from "./connected-accounts";
import { isPortOpen, PREVIEW_PROXY_PORT } from "./dev-server";
import { stopSandboxCommands, WORK_DIR } from "./project-sandbox";
import { isPreviewPauseEnabled, sandboxTimeoutMs } from "./provider/config";
import { runOrThrow } from "./provider/helpers";
import { parsePublicSandboxIdOrNull } from "./provider/ids";
import { getProvider } from "./provider/registry";
import { forgetSandbox, readOwnedSandbox } from "./sandbox-registry";

/**
 * Pauses a preview when its owner leaves and wakes it when they come back (#361), instead of
 * a kill and a cold boot. Only previews on our own accounts, at a provider that can pause;
 * the rows are in convex/pausedPreviews.ts.
 */

/** A pause saves the sandbox's memory to disk first. */
const PAUSE_TIMEOUT_MS = 60_000;
const WAKE_TIMEOUT_MS = 15_000;
/** How long a reload waits for the pause that its own leave started. */
const PAUSING_WAIT_MS = 5_000;
const PAUSING_POLL_MS = 500;
const SWEEP_CONCURRENCY = 5;

/** Tags a preview with the boot that made it. No other sandbox of ours has it, so none of them is ever paused. */
export const BOOT_ID_TAG = "bootId";

/** Our own account's provider for a public id. */
const openOurs = (publicId: string) => {
  const parsed = parsePublicSandboxIdOrNull(publicId);
  return parsed && parsed.account === undefined ? { provider: getProvider(parsed.provider), nativeId: parsed.nativeId } : null;
};

/** Never throws: a kill that fails stays due, and the sweep tries it again. */
const killPaused = async (internalKey: string, sandboxId: string) => {
  let killed = false;
  try {
    const ours = openOurs(sandboxId);
    await ours?.provider.kill(ours.nativeId, { requestTimeoutMs: KILL_TIMEOUT_MS });
    killed = true;
  } catch (error) {
    console.warn("[paused-previews] Could not kill a paused preview; the sweep tries again", errorLabel(error));
  }
  await convex.mutation(api.pausedPreviews.recordKill, { internalKey, sandboxId, killed }).catch((error: unknown) => {
    console.warn("[paused-previews] Could not record a kill", errorLabel(error));
  });
};

/**
 * Boot `bootId`'s owner left. "kill": this preview can't be paused, so end it as before.
 * "gone": it isn't theirs or no longer runs, or a newer boot has it; leave it alone.
 */
export const pauseOnLeave = async (publicId: string, userId: string, bootId: string): Promise<"paused" | "gone" | "kill"> => {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!isPreviewPauseEnabled() || !internalKey) return "kill";
  const parsed = parsePublicSandboxIdOrNull(publicId);
  if (!parsed) return "gone";
  if (parsed.account !== undefined) return "kill";
  const provider = getProvider(parsed.provider);
  if (!provider.pause) return "kill";
  const info = await readOwnedSandbox(publicId, userId);
  if (!info) return "gone";
  const { projectId, [BOOT_ID_TAG]: createdBootId } = info.metadata;
  if (!projectId || !createdBootId) return "kill";

  const sandboxId = `${parsed.provider}:${parsed.nativeId}`;
  const isStarted = await convex.mutation(api.pausedPreviews.startPause, {
    internalKey, ownerId: userId, projectId, sandboxId, bootId, createdBootId,
  });
  if (!isStarted) return "gone";
  forgetSandbox(sandboxId);
  try {
    await provider.pause(parsed.nativeId, { requestTimeoutMs: PAUSE_TIMEOUT_MS });
    if (await convex.mutation(api.pausedPreviews.finishPause, { internalKey, sandboxId })) return "paused";
  } catch (error) {
    console.warn("[paused-previews] Could not pause a preview", errorLabel(error));
  }
  await killPaused(internalKey, sandboxId);
  return "gone";
};

interface Paused {
  internalKey: string;
  userId: string;
  projectId: Id<"projects">;
}

/** The sandbox this boot could wake. None after a failure: a cold boot always works. */
export const findPausedPreview = async ({ internalKey, userId, projectId }: Paused) =>
  convex.query(api.pausedPreviews.getPaused, { internalKey, ownerId: userId, projectId }).catch((error: unknown) => {
    console.warn("[paused-previews] Could not look for a paused preview", errorLabel(error));
    return null;
  });

/** The project's paused preview won't be used again; the sweep kills it. */
export const discardPausedPreview = async ({ internalKey, userId, projectId }: Paused) => {
  await convex.mutation(api.pausedPreviews.discard, { internalKey, ownerId: userId, projectId }).catch((error: unknown) => {
    console.warn("[paused-previews] Could not discard a paused preview", errorLabel(error));
  });
};

/** All but the installed packages, without their caches: deleted files and old variables are in the rest. */
const CLEAR_PROJECT =
  `find ${WORK_DIR} -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} + && ` +
  `rm -rf ${WORK_DIR}/node_modules/.vite ${WORK_DIR}/node_modules/.cache`;

/**
 * Wakes the paused preview for boot `bootId`, with nothing of the last visit running or left in
 * it but the installed packages. Null when another tab took it. Any failure kills it and throws.
 */
export const wakePausedPreview = async ({ internalKey, userId, projectId, sandboxId, bootId }: Paused & { sandboxId: string; bootId: string }) => {
  const claim = () => convex.mutation(api.pausedPreviews.claim, { internalKey, ownerId: userId, projectId, sandboxId, bootId });
  const deadline = Date.now() + PAUSING_WAIT_MS;
  let claimed = await claim();
  while (claimed === "pausing" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, PAUSING_POLL_MS));
    claimed = await claim();
  }
  if (claimed === "gone") return null;

  try {
    if (claimed === "pausing") throw new Error("The pause took too long");
    const ours = openOurs(sandboxId);
    if (!ours?.provider.readMetadata) throw new Error("The provider can't wake a sandbox");
    // Before connecting, which alone wakes it.
    const metadata = await ours.provider.readMetadata(ours.nativeId, { requestTimeoutMs: WAKE_TIMEOUT_MS });
    if (metadata.userId !== userId || metadata.projectId !== projectId) throw new Error("Not this project's sandbox");
    const sandbox = await ours.provider.connect(ours.nativeId, {
      timeoutMs: sandboxTimeoutMs(ours.provider),
      requestTimeoutMs: WAKE_TIMEOUT_MS,
    });
    await stopSandboxCommands(sandbox);
    if (await isPortOpen(sandbox, PREVIEW_PROXY_PORT)) throw new Error("The last visit's proxy is still running");
    await runOrThrow(sandbox, CLEAR_PROJECT, { timeoutMs: WAKE_TIMEOUT_MS });
    return sandbox;
  } catch (error) {
    await killPaused(internalKey, sandboxId);
    throw error;
  }
};

/** Kills the paused previews that are due: too old, too many, or of a changed or deleted project. All, with pausing off. */
export const sweepPausedPreviews = async (internalKey: string) => {
  const due = await convex.query(api.pausedPreviews.listDue, { internalKey, all: !isPreviewPauseEnabled() });
  for (let i = 0; i < due.length; i += SWEEP_CONCURRENCY) {
    await Promise.all(due.slice(i, i + SWEEP_CONCURRENCY).map((sandboxId) => killPaused(internalKey, sandboxId)));
  }
};
