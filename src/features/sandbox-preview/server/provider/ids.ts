import { type AccountRef, PROVIDER_IDS, type ProviderId, type SandboxProvider } from "./types";

/** What a provider's own id, or a connection id, may contain: E2B ids are lowercase alphanumeric. */
export const NATIVE_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** E2B's snapshot ids also carry a namespace and a tag (`team/name:default`). */
const SNAPSHOT_ID = /^[A-Za-z0-9_.:/-]{1,256}$/;

const isProviderId = (value: string): value is ProviderId => (PROVIDER_IDS as readonly string[]).includes(value);

/** One account at a provider: `e2b` is ours, `e2b~<connectionId>` a user's. Key maps by this, never by the provider alone. */
export type AccountKey = ProviderId | `${ProviderId}~${string}`;

export const accountKey = (provider: ProviderId, account?: string): AccountKey =>
  account === undefined ? provider : `${provider}~${account}`;

/**
 * The account an id's prefix names. The connection id is only a pointer, never
 * proof of ownership: whoever opens the account must first check that the
 * connection belongs to the caller.
 */
const parseAccountKeyOrNull = (key: string): AccountRef | null => {
  const separator = key.indexOf("~");
  const provider = separator === -1 ? key : key.slice(0, separator);
  if (!isProviderId(provider)) return null;
  if (separator === -1) return { provider };
  const account = key.slice(separator + 1);
  return NATIVE_ID.test(account) ? { provider, account } : null;
};

/** The provider for exactly `target`'s account; another account of the same provider never matches. */
export const findProvider = <P extends SandboxProvider>(providers: readonly P[], target: AccountRef) =>
  providers.find(({ id, account }) => id === target.provider && account === target.account);

/**
 * The prefixed form of a sandbox id; also the canonical key servers cache it under.
 * Takes the whole sandbox, so its account can't be left out.
 */
export const toPublicSandboxId = ({ provider, account, id }: AccountRef & { id: string }) => `${accountKey(provider, account)}:${id}`;

/**
 * The id the client gets and round-trips (DELETE, PATCH sync, resumeSandboxId).
 * Our E2B's stays unprefixed while E2B is the only provider, so nothing client-visible changes.
 */
export const clientSandboxId = (sandbox: AccountRef & { id: string }, multiProvider: boolean) =>
  accountKey(sandbox.provider, sandbox.account) === "e2b" && !multiProvider ? sandbox.id : toPublicSandboxId(sandbox);

/**
 * The account and native id of a client-supplied sandbox id, or null when it is
 * malformed or names an unknown provider. An unprefixed id is our E2B's, so previews
 * opened before the seam keep working. Routing by the prefix proves nothing about
 * ownership: callers still check `info().metadata.userId`, and pass `account` to
 * `getProvider`, so an id that names a connection never reaches our account.
 */
export const parsePublicSandboxIdOrNull = (publicId: string): (AccountRef & { nativeId: string }) | null => {
  const separator = publicId.indexOf(":");
  const target = parseAccountKeyOrNull(separator === -1 ? "e2b" : publicId.slice(0, separator));
  const nativeId = separator === -1 ? publicId : publicId.slice(separator + 1);
  return target && NATIVE_ID.test(nativeId) ? { ...target, nativeId } : null;
};

/** One key per sandbox whether or not the client sent the prefix ("abc" and "e2b:abc"); null when malformed. */
export const canonicalSandboxIdOrNull = (publicId: string) => {
  const parsed = parsePublicSandboxIdOrNull(publicId);
  return parsed && toPublicSandboxId({ ...parsed, id: parsed.nativeId });
};

/**
 * The stored form of a snapshot id: it names its account as a public sandbox id
 * does (`blaxel:<id>`); our E2B's stays bare, as it was before other providers.
 */
export const toSnapshotRef = ({ provider, account, id }: AccountRef & { id: string }) => {
  const key = accountKey(provider, account);
  return key === "e2b" ? id : `${key}:${id}`;
};

/**
 * The account and native id of a stored snapshot id, or null when malformed. E2B's
 * own ids may contain a colon, so a prefix that names no account is part of a bare
 * E2B id; one with a `~` never is.
 */
export const parseSnapshotRefOrNull = (ref: string): (AccountRef & { id: string }) | null => {
  const separator = ref.indexOf(":");
  const target = separator === -1 ? null : parseAccountKeyOrNull(ref.slice(0, separator));
  const snapshot = target ? { ...target, id: ref.slice(separator + 1) } : { provider: "e2b" as const, id: ref };
  return SNAPSHOT_ID.test(snapshot.id) ? snapshot : null;
};
