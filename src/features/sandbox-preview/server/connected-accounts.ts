import { openProviderKey, type sealProviderKey } from "@/features/ai-providers/server/sealed-key";
import { convex } from "@/lib/convex-client";
import { errorLabel } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Doc } from "../../../../convex/_generated/dataModel";
import { areUserAccountsEnabled } from "./provider/config";
import { openUserE2bProvider } from "./provider/e2b";
import { sharedTimeout } from "./provider/helpers";
import {
  type AccountRef, type ConnectedE2b, type ConnectedProvider, SandboxConfigError, SandboxRateLimitError, SandboxTemplateNotReadyError,
  SandboxTimeoutError, SandboxUnreachableError, type TemplateBuildRef,
} from "./provider/types";

/**
 * Sandboxes on users' own provider accounts (ADR 0015, "Accounts"): the only place that
 * opens a stored connection. The key stays in this server's memory. An id's connection
 * is a pointer, so for a user's request it counts only when the connection is theirs.
 */

type Connection = Doc<"sandboxConnections">;
type Target = AccountRef & { account: string; nativeId: string };

/** For one kill, which on a user's account is three requests: a tag read, the kill and a read that confirms it. */
export const KILL_TIMEOUT_MS = 15_000;
/** For stopping everything on one connection. */
const STOP_ALL_TIMEOUT_MS = 60_000;
const STOP_CONCURRENCY = 5;

/** Longer than a sandbox start: it runs within one 300 s function call (`maxDuration`). */
const START_MS = 10 * 60_000;
/**
 * No sandbox of ours outlives this on a user's account: `forAccount` ends each within an hour
 * of its create, plus a margin for a start still under way. Only the user can keep one longer.
 */
const MAX_LIFE_MS = 70 * 60_000;

/**
 * Opens the row's account, for reaching and stopping what runs there. It has no image to start a sandbox from
 * unless given a `template`: to run a project, use `openReadyConnection`. Its errors never carry the key.
 */
export async function openConnection(row: Connection, template?: TemplateBuildRef): Promise<ConnectedE2b> {
  const apiKey = await openProviderKey(row, "sandboxConnections").catch(() => {
    throw new SandboxConfigError("The connected account's saved key could not be opened");
  });
  return openUserE2bProvider(row._id, { apiKey, template: template && `${template.templateId}:${template.buildId}` });
}

/** Opens the row's account for running a project, which only a connection whose template was built and tested can. */
export async function openReadyConnection(row: Connection): Promise<ConnectedProvider> {
  if (!row.template) throw new SandboxTemplateNotReadyError("The connected account's template is not ready");
  return openConnection(row, row.template);
}

/**
 * The connection an id names, when it is `userId`'s and usable. Null, for every reason alike,
 * means the sandbox is unknown: callers must never look on our account instead.
 */
export async function getOwnedConnection({ provider, account }: Pick<Target, "provider" | "account">, userId: string) {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey || !areUserAccountsEnabled()) return null;
  const row = await convex.query(api.sandboxConnections.getSealed, { internalKey, userId, connectionId: account });
  // Convex also takes other spellings of an id, under which we have no handles or cached sandboxes.
  return row?.provider === provider && row._id === account ? row : null;
}

/** Every account of the user's that opens, for finding a preview that may be on any of them. */
export async function openUserConnections(userId: string): Promise<ConnectedProvider[]> {
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY;
  if (!internalKey || !areUserAccountsEnabled()) return [];
  const rows = await convex.query(api.sandboxConnections.listSealed, { internalKey, userId });
  const opened = await Promise.all(rows.map((row) =>
    openConnection(row).catch((error: unknown) => {
      console.warn("[connected-accounts] Skipping a connection that can't be opened", row._id, errorLabel(error));
      return [];
    })));
  return opened.flat();
}

/**
 * Kills the sandbox of a runtime handle registered at `registeredAt`; throws unless it is gone.
 * A kill the provider refuses would never work, and its handle would block the project's secret
 * previews for good, so past the sandbox's maximum life it counts as gone. A provider that
 * doesn't answer or throttles us is no reason to give up: the next sweep asks again.
 */
export async function killConnected(internalKey: string, { provider, account, nativeId }: Target, registeredAt: number) {
  // Outside the `try`: a failure of ours is not the provider's answer.
  const row = await convex.query(api.sandboxConnections.getForCleanup, { internalKey, connectionId: account });
  try {
    if (row?.provider !== provider) throw new SandboxConfigError("The connected account was removed");
    const wasFound = await (await openConnection(row)).kill(nativeId, { requestTimeoutMs: KILL_TIMEOUT_MS });
    // A start under way during the change may still have used the old key.
    if (!wasFound && row.keyChangedAt !== undefined && registeredAt < row.keyChangedAt + START_MS) {
      throw new SandboxConfigError("Not found with the connected account's new key, which may open another account");
    }
  } catch (error) {
    const mayWorkLater = [SandboxUnreachableError, SandboxTimeoutError, SandboxRateLimitError].some((type) => error instanceof type);
    if (mayWorkLater || Date.now() - registeredAt <= MAX_LIFE_MS) throw error;
  }
}

/** Stops all we started on the account, paused sandboxes too, and says why each of the others could not be. */
async function stopStarted(row: Connection) {
  const provider = await openConnection(row);
  const timeout = sharedTimeout(STOP_ALL_TIMEOUT_MS);
  const ids = await provider.listStarted({ requestTimeoutMs: timeout() });
  const failures: unknown[] = [];
  for (let i = 0; i < ids.length; i += STOP_CONCURRENCY) {
    // Async, so that running out of time counts for each sandbox that is left.
    const kills = await Promise.allSettled(ids.slice(i, i + STOP_CONCURRENCY).map(async (id) =>
      provider.kill(id, { requestTimeoutMs: Math.min(timeout()!, KILL_TIMEOUT_MS) })));
    failures.push(...kills.flatMap((kill) => (kill.status === "rejected" ? [kill.reason] : [])));
  }
  return failures;
}

/** Throws unless all we started on the account is gone. */
async function stopEverything(row: Connection) {
  const failures = await stopStarted(row);
  if (failures.length) throw failures[0];
}

/**
 * Whether no template build of ours can still be running on the account, which the row must
 * outlive: E2B has no way to stop one. A build past its deadline counts as ended.
 */
async function isBuildOver(row: Connection) {
  const build = row.templateBuild;
  if (!build || build.expiresAt <= Date.now()) return true;
  const { templateId, buildId } = build;
  // Without ids it was never started; a request to create it is over by `START_MS`.
  if (!templateId || !buildId) return true;
  return ["ready", "error", "missing"].includes(await (await openConnection(row)).templates.status({ templateId, buildId }));
}

/**
 * One pass over the connections being removed, deleted accounts' included: stops their
 * sandboxes, then deletes the row and its key. Not before a start that began ahead of the
 * removal must have finished, nor while a template build is running, and after `MAX_LIFE_MS`
 * whether or not the kills worked.
 */
export async function sweepRemovedConnections(internalKey: string) {
  const rows = await convex.mutation(api.sandboxConnections.claimRemovals, { internalKey });
  const removed = await Promise.all(rows.map(async (row) => {
    // Before the pass: a start may still land behind its list.
    const age = Date.now() - row.removingAt!;
    try {
      const isStopped = await stopEverything(row).then(() => true, (error: unknown) => {
        console.warn("[connected-accounts] Could not stop every sandbox of a removed connection", row._id, errorLabel(error));
        return false;
      });
      if (age <= (isStopped ? START_MS : MAX_LIFE_MS)) return false;
      if (age <= MAX_LIFE_MS && !(await isBuildOver(row))) return false;
      await convex.mutation(api.sandboxConnections.finishRemoval, { internalKey, userId: row.userId, connectionId: row._id });
      return true;
    } catch (error) {
      console.error("[connected-accounts] Could not delete a removed connection", row._id, errorLabel(error));
      return false;
    }
  }));
  return { removed: removed.filter(Boolean).length, waiting: removed.filter((isRemoved) => !isRemoved).length };
}

/**
 * Takes the user's connection out of use and stops what runs there; the sweep then retries what
 * is left and deletes the key. Safe to repeat, and works while users' accounts are off. Returns how
 * many sandboxes could not be stopped, null when the account didn't even list them.
 */
export async function removeConnection(connection: { internalKey: string; userId: string; connectionId: string }) {
  // Checks whose it is, which the read after it doesn't.
  await convex.mutation(api.sandboxConnections.beginRemoval, connection);
  try {
    const { internalKey, connectionId } = connection;
    const row = await convex.query(api.sandboxConnections.getForCleanup, { internalKey, connectionId });
    return row ? (await stopStarted(row)).length : 0;
  } catch (error) {
    console.warn("[connected-accounts] Could not list what runs on a connection being removed", errorLabel(error));
    return null;
  }
}

/**
 * Gives a connection a new, tested key. It may belong to another account, where nothing the old
 * key started can be found, so that is stopped first. "not_stopped" keeps the old key: the user
 * must add the new one as a new connection.
 */
export async function replaceConnectionKey(args: {
  internalKey: string;
  userId: string;
  connectionId: string;
  key: Awaited<ReturnType<typeof sealProviderKey>> & { workspace?: string };
}): Promise<"replaced" | "not_found" | "not_stopped"> {
  const { key, ...connection } = args;
  const row = await convex.query(api.sandboxConnections.getSealed, connection);
  if (!row) return "not_found";
  try {
    await stopEverything(row);
  } catch (error) {
    console.warn("[connected-accounts] Kept the old key: its sandboxes could not be stopped", row._id, errorLabel(error));
    return "not_stopped";
  }
  await convex.mutation(api.sandboxConnections.update, { ...connection, key: { ...key, replaces: row.secretRef } });
  return "replaced";
}
