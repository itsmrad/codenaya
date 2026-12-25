import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { getOwnedConnection, killConnected, KILL_TIMEOUT_MS, openConnection } from "./connected-accounts";
import { canonicalSandboxIdOrNull, parsePublicSandboxIdOrNull, toPublicSandboxId } from "./provider/ids";
import { BLAXEL_MAX_SESSION_MS, isProviderConfigured } from "./provider/config";
import { getProvider } from "./provider/registry";
import type { AccountRef, Sandbox } from "./provider/types";

const KILL_CONCURRENCY = 5;

/** The boot read an env that changed since (or a deleted project), was replaced by a newer boot, or is blocked by an unkilled runtime. */
export class RuntimeAdmissionError extends Error {
  name = "RuntimeAdmissionError";
  constructor(reason: "replaced" | "blocked" | "outdated") {
    super(
      reason === "replaced"
        ? "A newer preview of this project started, so this one stopped."
        : reason === "blocked"
          ? "An earlier preview of this project with outdated environment variables could not be " +
            "stopped yet. Try again in a minute."
          : "The project's environment variables changed while the preview was starting. " +
            "Start the preview again.",
    );
  }
}

/**
 * Registers `sandbox` as a secret runtime at `generation` and admits it
 * (convex/runtimeHandles.ts). Call it before any secret reaches the sandbox;
 * on RuntimeAdmissionError the caller must not inject and should kill it.
 */
export async function admitSecretRuntime(args: {
  internalKey: string;
  projectId: Id<"projects">;
  ownerId: string;
  sandbox: Sandbox;
  generation: number;
  /** A fresh boot, which has killed the project's earlier previews. */
  replacesPreviews: boolean;
}) {
  const { internalKey, sandbox, ...rest } = args;
  const handleId = await convex.mutation(api.runtimeHandles.registerRuntime, {
    internalKey,
    ...rest,
    sandboxId: toPublicSandboxId(sandbox),
  });
  const admission = await convex.mutation(api.runtimeHandles.admitRuntime, { internalKey, handleId });
  if (admission !== "admitted") throw new RuntimeAdmissionError(admission);
}

/** A Blaxel sandbox's maximum life, plus a margin for clock skew and a late delete. */
const BLAXEL_EXPIRED_MS = BLAXEL_MAX_SESSION_MS + 5 * 60_000;

/**
 * Kills one sandbox by public id. A sandbox already gone counts as killed, and so does a
 * Blaxel one of ours past its maximum life once the keys are removed: no kill can reach it
 * then, and its handle would block the project's secret previews for good. `killConnected`
 * has the like for a user's account. Any other id that can't be read or opened throws,
 * since what it names may still be running.
 */
const killSandbox = async (internalKey: string, publicId: string, registeredAt: number) => {
  const parsed = parsePublicSandboxIdOrNull(publicId);
  if (!parsed) throw new Error("Unreadable sandbox id");
  const { provider, account, nativeId } = parsed;
  if (account !== undefined) return killConnected(internalKey, { provider, account, nativeId }, registeredAt);
  const unkeyed = provider === "blaxel" && !isProviderConfigured("blaxel");
  // Registered after the create, so the sandbox is at least as old as its handle.
  if (unkeyed && Date.now() - registeredAt > BLAXEL_EXPIRED_MS) return;
  await getProvider(provider).kill(nativeId, { requestTimeoutMs: KILL_TIMEOUT_MS });
};

/**
 * Has the sweep retry the kill of a sandbox on a user's account, where nothing else ends it
 * early. The caller has checked whose account it is. Never throws; ours is left to expire.
 */
export async function retryKillLater(sandbox: AccountRef & { id: string }) {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (sandbox.account === undefined || !internalKey) return;
  await convex.mutation(api.runtimeHandles.recordUnkilled, { internalKey, sandboxId: toPublicSandboxId(sandbox) }).catch((error: unknown) => {
    console.error("[runtime-fence] could not record a failed kill", errorLabel(error));
  });
}

/**
 * Kills a sandbox on `userId`'s own connected account. False when it is gone, or the
 * connection isn't theirs; a kill that fails throws, and the sweep retries it.
 */
export async function killOwnConnected(target: AccountRef & { account: string; nativeId: string }, userId: string) {
  const connection = await getOwnedConnection(target, userId);
  if (!connection) return false;
  // Only from here on: recording a kill for someone else's id would stop their sandbox.
  try {
    return await (await openConnection(connection)).kill(target.nativeId, { requestTimeoutMs: KILL_TIMEOUT_MS });
  } catch (error) {
    await retryKillLater({ ...target, id: target.nativeId });
    throw error;
  }
}

/**
 * Kills the sandboxes of revoked handles (outdated by an env change, or whose
 * kill failed before) in one sandbox, one project, or any project, and records
 * each outcome. A failed kill leaves the handle revoke_failed, which denies the
 * project's secret runtime until a later sweep kills it. Returns the revoked
 * sandboxes it found, so a caller can refuse to keep using one.
 */
export async function killRevokedRuntimes(
  internalKey: string,
  scope: { projectId?: Id<"projects">; sandboxId?: string } = {},
) {
  const sandboxId = scope.sandboxId && (canonicalSandboxIdOrNull(scope.sandboxId) ?? scope.sandboxId);
  const handles = await convex.query(api.runtimeHandles.listRevokedHandles, {
    internalKey,
    projectId: scope.projectId,
    sandboxId,
  });
  const outcomes: boolean[] = [];
  // A few at a time: a burst of kills can trip the provider's rate limit and leave handles revoke_failed.
  for (let i = 0; i < handles.length; i += KILL_CONCURRENCY) {
    outcomes.push(
      ...(await Promise.all(
        handles.slice(i, i + KILL_CONCURRENCY).map(async ({ _id, _creationTime, sandboxId }) => {
          const killed = await killSandbox(internalKey, sandboxId, _creationTime).then(
            () => true,
            (error: unknown) => {
              // On a user's account the text is E2B's own, which could echo their key.
              const isOnConnection = parsePublicSandboxIdOrNull(sandboxId)?.account !== undefined;
              console.error("[runtime-fence] could not kill a revoked runtime", sandboxId, isOnConnection ? errorLabel(error) : error);
              return false;
            },
          );
          await convex.mutation(api.runtimeHandles.recordKill, { internalKey, handleId: _id, killed });
          return killed;
        }),
      )),
    );
  }
  return {
    sandboxIds: handles.map((handle) => handle.sandboxId),
    failed: outcomes.filter((killed) => !killed).length,
  };
}

/**
 * After an env change made outside a preview boot: stop the project's previews
 * still holding the old values. Never throws; the sweep retries what this misses.
 */
export const killOutdatedPreviews = (internalKey: string, projectId: Id<"projects">) =>
  killRevokedRuntimes(internalKey, { projectId }).then(
    () => undefined,
    (error: unknown) => {
      console.error("[runtime-fence] could not stop outdated previews; the sweep retries", error instanceof Error ? error.name : "unknown");
    },
  );

export const REVOKED_RUNTIME_MESSAGE =
  "This preview was stopped because the project's environment variables changed. Start the preview again.";

/** Whether `publicId` is a revoked runtime, which this kills; a revoked sandbox takes no more syncs or repairs. */
export async function isRevokedRuntime(publicId: string) {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  // Without the key no boot could register a handle.
  if (!internalKey) return false;
  return (await killRevokedRuntimes(internalKey, { sandboxId: publicId })).sandboxIds.length > 0;
}
