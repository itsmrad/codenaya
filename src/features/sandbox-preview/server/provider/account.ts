import { sharedTimeout } from "./helpers";
import { NATIVE_ID } from "./ids";
import {
  type ConnectedProvider, type Sandbox, SandboxConfigError, type SandboxMeta, SandboxNotFoundError, SandboxUnreachableError, type TaggedProvider,
} from "./types";

/** Marks what we made in a user's account, which may hold sandboxes of their own. */
export const CONNECTION_TAG = "codenayaConnection";
/**
 * When our use of a sandbox ends, in epoch ms, set at create. `connect` extends a sandbox's
 * lifetime but never past this, so an old enough one is gone even if no kill can reach it.
 */
export const EXPIRY_TAG = "codenayaExpiresAt";

/** Set at create instead of the expiry on one that pauses at its timeout, which has no end of its own. */
export const KEPT_TAG = "codenayaKept";

/** What E2B's `connect` extends a lifetime to when not told. */
const CONNECT_MS = 5 * 60_000;

/**
 * `provider`, already open with a user's key, as their connection `connectionId`. Everything
 * it returns names the connection, since a sandbox without an account counts as ours. It
 * lists, opens and kills only sandboxes tagged with the connection; any other id is one that
 * doesn't exist.
 *
 * Each member is written out rather than spread from `provider`, so a method added to the
 * seam is missing here until someone decides how it checks the tag.
 */
export const forAccount = (provider: TaggedProvider, connectionId: string): ConnectedProvider => {
  // An absent account means ours, and an unparsable one makes ids nobody can open or kill.
  if (!connectionId || !NATIVE_ID.test(connectionId)) throw new SandboxConfigError("Invalid sandbox connection id");
  const { snapshot, createFromSnapshot, deleteSnapshot } = provider;

  const tagged = (metadata?: SandboxMeta) => ({ ...metadata, [CONNECTION_TAG]: connectionId });
  const forCreate = (opts: { timeoutMs: number; metadata: SandboxMeta; pauseOnTimeout?: boolean }) => ({
    timeoutMs: Math.min(opts.timeoutMs, provider.maxSessionMs),
    metadata: {
      ...tagged(opts.metadata),
      ...(opts.pauseOnTimeout ? { [KEPT_TAG]: "true" } : { [EXPIRY_TAG]: String(Date.now() + provider.maxSessionMs) }),
    },
  });
  const isTagged = (metadata: SandboxMeta) => metadata[CONNECTION_TAG] === connectionId;
  const assertTagged = (metadata: SandboxMeta) => {
    // The same error as for no such sandbox: whose it is, is not ours to tell.
    if (!isTagged(metadata)) throw new SandboxNotFoundError("Sandbox not found");
  };
  const falseIfGone = (error: unknown) => {
    if (error instanceof SandboxNotFoundError) return false as const;
    throw error;
  };

  /** False when it was already gone. Either answer counts only once a read no longer finds the sandbox. */
  const killForSure = async (id: string, timeout: () => number | undefined) => {
    const isKilled = await provider.kill(id, { requestTimeoutMs: timeout() }).catch(falseIfGone);
    if (await provider.readMetadata(id, { requestTimeoutMs: timeout() }).catch(falseIfGone)) {
      throw new SandboxUnreachableError("The provider still has the sandbox after its kill");
    }
    return isKilled;
  };
  const own = (sandbox: Sandbox): Sandbox => ({
    ...sandbox,
    account: connectionId,
    kill: async (opts) => {
      await killForSure(sandbox.id, sharedTimeout(opts?.requestTimeoutMs));
    },
  });

  return {
    id: provider.id,
    account: connectionId,
    maxSessionMs: provider.maxSessionMs,
    create: async (opts) => own(await provider.create({ ...opts, ...forCreate(opts) })),
    connect: async (id, opts) => {
      const timeout = sharedTimeout(opts?.requestTimeoutMs);
      // Before connecting: that alone extends the lifetime, or resumes a paused sandbox.
      const metadata = await provider.readMetadata(id, { requestTimeoutMs: timeout() });
      assertTagged(metadata);
      const left = metadata[KEPT_TAG] === "true" ? provider.maxSessionMs : Number(metadata[EXPIRY_TAG]) - Date.now();
      // Also when the tag is missing: how long it has lived is then unknown.
      if (!(left > 0)) throw new SandboxNotFoundError("Sandbox not found");
      const timeoutMs = Math.min(opts?.timeoutMs ?? CONNECT_MS, left);
      return own(await provider.connect(id, { ...opts, timeoutMs, requestTimeoutMs: timeout() }));
    },
    inspect: async (id, opts) => {
      const { metadata, ...sandbox } = await provider.inspect(id, opts);
      assertTagged(metadata);
      return own(sandbox);
    },
    list: async (query) =>
      (await provider.list({ ...query, metadata: tagged(query.metadata) }))
        .filter(({ metadata }) => isTagged(metadata))
        .map((listed) => ({ ...listed, account: connectionId })),
    pause: provider.pause && (async (id, opts) => {
      const timeout = sharedTimeout(opts?.requestTimeoutMs);
      assertTagged(await provider.readMetadata(id, { requestTimeoutMs: timeout() }));
      await provider.pause!(id, { requestTimeoutMs: timeout() });
    }),
    readMetadata: async (id, opts) => {
      const metadata = await provider.readMetadata(id, opts);
      assertTagged(metadata);
      return metadata;
    },
    listEvery: async (metadata, opts) =>
      (await provider.listEvery(tagged(metadata), opts))
        .filter((listed) => isTagged(listed.metadata))
        .map((listed) => ({ ...listed, account: connectionId })),
    listStarted: async (opts) =>
      (await provider.listEvery(tagged(), opts)).filter(({ metadata }) => isTagged(metadata)).map(({ id }) => id),
    kill: async (id, opts) => {
      const timeout = sharedTimeout(opts?.requestTimeoutMs);
      const metadata = await provider.readMetadata(id, { requestTimeoutMs: timeout() }).catch(falseIfGone);
      return metadata && isTagged(metadata) ? killForSure(id, timeout) : false;
    },
    snapshot: snapshot && (async (sandbox, opts) => {
      if (sandbox.provider !== provider.id || sandbox.account !== connectionId) throw new Error("Not a sandbox of this connection");
      return snapshot({ ...sandbox, account: undefined }, opts);
    }),
    createFromSnapshot: createFromSnapshot && (async (snapshotId, opts) =>
      own(await createFromSnapshot(snapshotId, { ...opts, ...forCreate(opts) }))),
    // A snapshot has no tags, so this can't tell ours from one the user made: pass only ids we stored.
    deleteSnapshot,
  };
};
