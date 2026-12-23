import { sharedTimeout } from "./helpers";
import { NATIVE_ID } from "./ids";
import {
  type Sandbox, SandboxConfigError, type SandboxMeta, SandboxNotFoundError, type SandboxProvider, type TaggedProvider,
} from "./types";

/** Marks what we made in a user's account, which may hold sandboxes of their own. */
export const CONNECTION_TAG = "codenayaConnection";

/**
 * `provider`, already open with a user's key, as their connection `connectionId`. Everything
 * it returns names the connection, since a sandbox without an account counts as ours. It
 * lists, opens and kills only sandboxes tagged with the connection; any other id is one that
 * doesn't exist.
 *
 * Each member is written out rather than spread from `provider`, so a method added to the
 * seam is missing here until someone decides how it checks the tag.
 */
export const forAccount = (provider: TaggedProvider, connectionId: string): SandboxProvider => {
  // An absent account means ours, and an unparsable one makes ids nobody can open or kill.
  if (!connectionId || !NATIVE_ID.test(connectionId)) throw new SandboxConfigError("Invalid sandbox connection id");
  const { snapshot, createFromSnapshot, deleteSnapshot } = provider;

  const own = (sandbox: Sandbox): Sandbox => ({ ...sandbox, account: connectionId });
  const tagged = (metadata?: SandboxMeta) => ({ ...metadata, [CONNECTION_TAG]: connectionId });
  const isTagged = (metadata: SandboxMeta) => metadata[CONNECTION_TAG] === connectionId;
  const assertTagged = (metadata: SandboxMeta) => {
    // The same error as for no such sandbox: whose it is, is not ours to tell.
    if (!isTagged(metadata)) throw new SandboxNotFoundError("Sandbox not found");
  };

  return {
    id: provider.id,
    account: connectionId,
    maxSessionMs: provider.maxSessionMs,
    create: async (opts) => own(await provider.create({ ...opts, metadata: tagged(opts.metadata) })),
    connect: async (id, opts) => {
      const timeout = sharedTimeout(opts?.requestTimeoutMs);
      // Before connecting: that alone extends the lifetime, or resumes a paused sandbox.
      assertTagged(await provider.readMetadata(id, { requestTimeoutMs: timeout() }));
      return own(await provider.connect(id, { ...opts, requestTimeoutMs: timeout() }));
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
    kill: async (id, opts) => {
      const timeout = sharedTimeout(opts?.requestTimeoutMs);
      try {
        assertTagged(await provider.readMetadata(id, { requestTimeoutMs: timeout() }));
        return await provider.kill(id, { ...opts, requestTimeoutMs: timeout() });
      } catch (error) {
        if (error instanceof SandboxNotFoundError) return false;
        throw error;
      }
    },
    snapshot: snapshot && (async (sandbox, opts) => {
      if (sandbox.provider !== provider.id || sandbox.account !== connectionId) throw new Error("Not a sandbox of this connection");
      return snapshot({ ...sandbox, account: undefined }, opts);
    }),
    createFromSnapshot: createFromSnapshot && (async (snapshotId, opts) =>
      own(await createFromSnapshot(snapshotId, { ...opts, metadata: tagged(opts.metadata) }))),
    // A snapshot has no tags, so this can't tell ours from one the user made: pass only ids we stored.
    deleteSnapshot,
  };
};
