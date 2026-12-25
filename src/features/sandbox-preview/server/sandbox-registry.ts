import { getOwnedConnection, openConnection } from "./connected-accounts";
import { isPreviewPauseEnabled, parseProviderConfig } from "./provider/config";
import { canonicalSandboxIdOrNull, parsePublicSandboxIdOrNull, toPublicSandboxId } from "./provider/ids";
import { getProvider } from "./provider/registry";
import { sharedTimeout } from "./provider/helpers";
import { type AccountRef, type Sandbox, type SandboxInfo, SandboxNotFoundError, type SandboxProvider } from "./provider/types";

interface OwnedSandbox {
  /** Dropped from an expired entry that is kept for its reinstall. */
  sandbox?: Sandbox;
  userId: string;
  /** Re-runs the install through the boot stream; only on the instance that booted it. */
  reinstall?: () => void;
  reinstallDone?: () => Promise<void>;
  /** On a user's account only: when to open it again, since it may have been removed. */
  expiresAt?: number;
}

/** How long a handle to a user's account, and so its key, is kept. */
const CONNECTED_HANDLE_MS = 5 * 60_000;

/** By handle, so remembering the same one again, as a resumed boot does, doesn't keep it longer. */
const expiries = new WeakMap<Sandbox, number>();
const expiryOf = (sandbox: Sandbox) => {
  if (sandbox.account === undefined) return undefined;
  const expiresAt = expiries.get(sandbox) ?? Date.now() + CONNECTED_HANDLE_MS;
  expiries.set(sandbox, expiresAt);
  return expiresAt;
};
const isExpired = ({ expiresAt }: OwnedSandbox) => expiresAt !== undefined && expiresAt <= Date.now();

/**
 * Connected sandbox handles by public sandbox id, so each preview file sync skips
 * `connect` + `info` (~2s of the edit→preview latency, #179).
 *
 * On `globalThis` because `next dev` may load each route in its own module
 * instance. The cache is per server instance: one that did not create the
 * sandbox connects once, checks the owner and caches the handle.
 */
const globalForSandboxes = globalThis as typeof globalThis & {
  __codenayaSandboxes?: Map<string, OwnedSandbox>;
};
const sandboxes = (globalForSandboxes.__codenayaSandboxes ??= new Map());

const remember = (key: string, sandbox: Sandbox, owned: Omit<OwnedSandbox, "sandbox" | "expiresAt">) => {
  const expiresAt = expiryOf(sandbox);
  const entry: OwnedSandbox = { ...owned, sandbox, expiresAt };
  sandboxes.set(key, entry);
  if (expiresAt === undefined) return;
  setTimeout(() => {
    // One still booting keeps its entry, which holds its reinstall; its boot drops it.
    entry.sandbox = undefined;
    if (!entry.reinstall && sandboxes.get(key) === entry) sandboxes.delete(key);
  }, expiresAt - Date.now()).unref();
};

export const rememberSandbox = (
  sandbox: Sandbox,
  userId: string,
  reinstall?: () => void,
  reinstallDone?: () => Promise<void>,
) => {
  remember(toPublicSandboxId(sandbox), sandbox, { userId, reinstall, reinstallDone });
};

/**
 * Asks the instance that booted the sandbox to re-run its install, so the
 * output reaches the preview terminal. `false` when this instance didn't boot it.
 */
/** The cache entry for a client id, prefixed or not. */
const cached = (sandboxId: string) => sandboxes.get(canonicalSandboxIdOrNull(sandboxId) ?? "");

export const requestReinstall = (sandboxId: string) => {
  const reinstall = cached(sandboxId)?.reinstall;
  reinstall?.();
  return Boolean(reinstall);
};

/** A sync must not acknowledge a queued stream install while Vite is stopped (#774). */
export const waitForReinstall = (sandboxId: string) =>
  cached(sandboxId)?.reinstallDone?.() ?? Promise.resolve();

export const forgetSandbox = (sandboxId: string) => {
  sandboxes.delete(canonicalSandboxIdOrNull(sandboxId) ?? "");
};

/** The account an id names, ours or `userId`'s own connection; null when it can't be used. */
const openProvider = async ({ provider, account }: AccountRef, userId: string): Promise<SandboxProvider | null> => {
  if (account === undefined) return parseProviderConfig().configured[provider] ? getProvider(provider) : null;
  const connection = await getOwnedConnection({ provider, account }, userId);
  return connection && (await openConnection(connection));
};

/** For one check, which is two reads. */
const CHECK_TIMEOUT_MS = 8_000;

/**
 * What the provider says now about `userId`'s running sandbox. It only reads, so unlike
 * `getOwnedSandbox` it never extends or resumes one. Null in the cases where that answers
 * null, and for one that is no longer running; rejects when the provider gives no clear answer.
 */
export const readOwnedSandbox = async (sandboxId: string, userId: string): Promise<SandboxInfo | null> => {
  const parsed = parsePublicSandboxIdOrNull(sandboxId);
  const provider = parsed && (await openProvider(parsed, userId));
  if (!provider) return null;
  if (!provider.inspect) throw new Error("The provider can't read a sandbox without connecting to it");
  const timeout = sharedTimeout(CHECK_TIMEOUT_MS);
  try {
    const sandbox = await provider.inspect(parsed.nativeId, { requestTimeoutMs: timeout() });
    const info = await sandbox.info({ requestTimeoutMs: timeout() });
    return info.metadata?.userId === userId ? info : null;
  } catch (error) {
    if (error instanceof SandboxNotFoundError) return null;
    throw error;
  }
};

/**
 * The sandbox when `userId` owns it, `null` when someone else does, the id is
 * malformed or its provider is not configured: all alike, so a caller can't probe
 * which providers or sandboxes exist. A sandbox the provider no longer has
 * (expired, killed) is null too; any other provider failure rejects. On a connected
 * account the connection must be the user's as well: that account's owner can write
 * any metadata.
 */
export const getOwnedSandbox = async (
  sandboxId: string,
  userId: string,
): Promise<Sandbox | null> => {
  // The id comes from the client: its prefix only picks the provider, the owner is checked below.
  const parsed = parsePublicSandboxIdOrNull(sandboxId);
  if (!parsed) return null;
  const key = toPublicSandboxId({ ...parsed, id: parsed.nativeId });
  const known = sandboxes.get(key);
  // Checked here too: a paused server instance runs its timers late.
  let owned = known?.sandbox && !isExpired(known) ? { sandbox: known.sandbox, userId: known.userId } : undefined;

  if (!owned) {
    const provider = await openProvider(parsed, userId);
    if (!provider) return null;
    let sandbox: Sandbox;
    let ownerId: string | undefined;
    try {
      // Connecting wakes a paused one, so whose it is and that it runs are read first (#361).
      if (isPreviewPauseEnabled() && provider.inspect) {
        const running = await provider.inspect(parsed.nativeId);
        if ((await running.info()).metadata?.userId !== userId) return null;
      }
      sandbox = await provider.connect(parsed.nativeId);
      ownerId = (await sandbox.info()).metadata?.userId;
    } catch (error) {
      if (error instanceof SandboxNotFoundError) return null;
      throw error;
    }

    if (ownerId !== userId) {
      return null;
    }

    owned = { sandbox, userId: ownerId };
    // Read again: a boot that ended meanwhile took its reinstall with it.
    remember(key, sandbox, { ...sandboxes.get(key), userId: ownerId });
  }

  return owned.userId === userId ? owned.sandbox : null;
};
