/**
 * The vendor-neutral sandbox seam (ADR 0015). Callers depend on these types;
 * only the adapters (`e2b.ts`, `blaxel.ts`) import a vendor SDK.
 */

/** Every provider with an adapter. A public sandbox id must name one of these. */
export const PROVIDER_IDS = ["e2b", "blaxel"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** An account at a provider: `account` is the id of a user's saved connection; absent means ours. */
export interface AccountRef {
  readonly provider: ProviderId;
  readonly account?: string;
}

/**
 * Tags set at create and filtered on by `list` ({ userId, projectId, messageId, ... }).
 * Ownership is checked against `userId`, so every adapter must store it.
 */
export type SandboxMeta = Record<string, string>;

/** Bounds every adapter call by the caller's remaining budget. */
export interface RequestOptions {
  requestTimeoutMs?: number;
}

export interface RunOptions extends RequestOptions {
  cwd?: string;
  envs?: Record<string, string>;
  /** How long the command may run; 0 means no limit. */
  timeoutMs?: number;
  onStdout?: (data: string) => void;
  onStderr?: (data: string) => void;
  /** The provider's default user when absent. Only E2B's differs from root. */
  user?: "root";
}

export interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface SandboxInfo {
  metadata: SandboxMeta;
  /** When the provider kills the sandbox; the warm-preview lookup needs time left. */
  endAt: Date;
  /** False when this sandbox's image cannot be snapshotted (E2B: envd older than 0.5.0); unknown when absent. */
  canSnapshot?: boolean;
}

export interface ListedSandbox extends SandboxInfo {
  id: string;
  /** The connection it runs on; absent means ours. */
  account?: string;
}

/** A command started with `run` or `start` that is still running. */
export interface SandboxCommand {
  pid: number;
  cmd: string;
  args: string[];
  /** The envs it was started with, not its whole environment. */
  envs: Record<string, string>;
  cwd?: string;
}

export interface Sandbox extends AccountRef {
  /** The provider's own id; the public id is `toPublicSandboxId(sandbox)`. */
  readonly id: string;
  /** Resolves with the exit code instead of throwing on a non-zero exit. */
  run(command: string, opts?: RunOptions): Promise<RunResult>;
  /**
   * Starts `command` in the background with no time limit (dev server, proxy) and
   * resolves once it started. Output streams until it exits or the sandbox dies.
   */
  start(command: string, opts?: Omit<RunOptions, "timeoutMs">): Promise<{ pid: number }>;
  /** Writes every file in one batch where the provider can; parent directories are created. */
  writeFiles(files: { path: string; data: string | ArrayBuffer }[], opts?: RequestOptions & Pick<RunOptions, "user">): Promise<void>;
  readFile(path: string, format: "text", opts?: RequestOptions): Promise<string>;
  readFile(path: string, format: "bytes", opts?: RequestOptions): Promise<Uint8Array>;
  /** Public https URL of `port` that the preview iframe can load, WebSocket upgrades included. */
  previewUrl(port: number): Promise<string>;
  info(opts?: RequestOptions): Promise<SandboxInfo>;
  kill(opts?: RequestOptions): Promise<void>;
  /** The provider's own command list; without one, `listCommands` in helpers.ts reads /proc. */
  listCommands?(opts?: RequestOptions): Promise<SandboxCommand[]>;
  /** Signals one listed command's root process, without its children; for when `run` fails. */
  killCommand?(pid: number, opts?: RequestOptions): Promise<boolean>;
}

export interface CreateOptions extends RequestOptions {
  /** The provider's template/image/snapshot name; the adapter's configured default when absent. */
  image?: string;
  /** Sandbox lifetime. */
  timeoutMs: number;
  metadata: SandboxMeta;
  /** Requests forwarded to a port carry `Host: localhost:<port>`, as the dev servers expect. */
  localHostHeader?: boolean;
  /** At the end of its time it is paused, as by `pause`, not killed. Only for a provider with `pause`. */
  pauseOnTimeout?: boolean;
  /**
   * Its ports answer without the provider's own access token, whatever the account's default. Not
   * the provider's control port, through which commands run: that always asks for its token.
   */
  publicPorts?: boolean;
}

export interface SandboxProvider {
  readonly id: ProviderId;
  /** The connection whose account this opens; absent means ours. */
  readonly account?: string;
  /** Longest sandbox lifetime the account allows. */
  readonly maxSessionMs: number;
  create(opts: CreateOptions): Promise<Sandbox>;
  /** `timeoutMs` extends the sandbox's lifetime from now. */
  connect(id: string, opts?: RequestOptions & { timeoutMs?: number }): Promise<Sandbox>;
  /** Observe an already-running sandbox without resuming it or changing its expiration. */
  inspect?(id: string, opts?: RequestOptions): Promise<Sandbox>;
  /** Running sandboxes whose metadata matches every given tag; one page of up to `limit`. */
  list(query: { metadata?: SandboxMeta; limit?: number } & RequestOptions): Promise<ListedSandbox[]>;
  /** False when the sandbox was already gone. */
  kill(id: string, opts?: RequestOptions): Promise<boolean>;
  /**
   * Stops a sandbox but keeps it, without a time limit, until `connect` wakes it or `kill` ends
   * it. A provider that can't leaves it out, and its previews are killed instead.
   */
  pause?(id: string, opts?: RequestOptions): Promise<void>;
  /** A sandbox's tags, running or paused, without waking it. A provider with `pause` has it. */
  readMetadata?(id: string, opts?: RequestOptions): Promise<SandboxMeta>;
  /** Like `list`, but every page, and paused sandboxes too. A provider with `pause` has it. */
  listEvery?(metadata: SandboxMeta, opts?: RequestOptions): Promise<ListedSandbox[]>;
  // Swarm worker sandboxes only. A provider without them leaves all three out.
  snapshot?(sandbox: Sandbox, opts?: RequestOptions): Promise<string>;
  createFromSnapshot?(snapshotId: string, opts: Omit<CreateOptions, "image">): Promise<Sandbox>;
  deleteSnapshot?(snapshotId: string, opts?: RequestOptions): Promise<boolean>;
}

/**
 * What `forAccount` needs to put a user's account behind the seam: the tags of a sandbox
 * it knows only by id. Both reads leave the sandbox, and its expiration, as they are.
 */
export interface TaggedProvider extends SandboxProvider {
  /** Running or paused; SandboxNotFoundError when there is none. */
  readMetadata(id: string, opts?: RequestOptions): Promise<SandboxMeta>;
  /** With the metadata the same request read. */
  inspect(id: string, opts?: RequestOptions): Promise<Sandbox & { metadata: SandboxMeta }>;
  /** Like `list`, but every page, and paused sandboxes too. */
  listEvery(metadata: SandboxMeta, opts?: RequestOptions): Promise<ListedSandbox[]>;
}

/** A user's account behind the seam, as `forAccount` returns it. */
export interface ConnectedProvider extends SandboxProvider {
  readonly account: string;
  /** Ids of all we started there, running or paused, on every page. The timeout covers all of them. */
  listStarted(opts?: RequestOptions): Promise<string[]>;
}

export type ConnectedE2b = ConnectedProvider & { readonly templates: TemplateBuilder };

/** A template and one build of it, as the provider names them. */
export interface TemplateBuildRef {
  templateId: string;
  buildId: string;
}

/**
 * Builds our template in a user's account. It may hold templates of their own, so pass only
 * names and ids that we saved on the connection.
 */
export interface TemplateBuilder {
  /** The template with this name, its newest build, and whether everyone can start it. Null when the name is free. */
  find(name: string): Promise<{ templateId: string; buildId?: string; isPublic?: boolean } | null>;
  /** Registers a template and a build, which stays "waiting" until `start`. */
  create(name: string): Promise<TemplateBuildRef>;
  start(build: TemplateBuildRef): Promise<void>;
  /** "missing": the account has no such build. */
  status(build: TemplateBuildRef): Promise<"waiting" | "building" | "ready" | "error" | "missing">;
}

/** Missing or rejected credentials; routes report it as the `config` failure. */
export class SandboxConfigError extends Error {
  name = "SandboxConfigError";
}

// The next four are thrown only for a user's account. Our own accounts' errors, and what
// routes and failover make of them, are unchanged.

/** The provider refused the key itself (401), unlike a configuration mistake of ours. */
export class SandboxKeyRejectedError extends SandboxConfigError {
  name = "SandboxKeyRejectedError";
}

/** The key works but the account may not do this (403): blocked, or out of credit. */
export class SandboxAccountBlockedError extends Error {
  name = "SandboxAccountBlockedError";
}

/** The account has no template to create from yet: its build must be finished first. */
export class SandboxTemplateNotReadyError extends SandboxConfigError {
  name = "SandboxTemplateNotReadyError";
}

/** The account has no such image or snapshot to create from. */
export class SandboxImageNotFoundError extends Error {
  name = "SandboxImageNotFoundError";
}

/** No answer from the provider, or none that says the request worked: the network, its gateway or its API failed. */
export class SandboxUnreachableError extends Error {
  name = "SandboxUnreachableError";
}

/** The provider has no such sandbox: it expired, was killed or never existed. */
export class SandboxNotFoundError extends Error {
  name = "SandboxNotFoundError";
}

/** The provider throttled us or the account is out of quota; routes report `rate_limit`. */
export class SandboxRateLimitError extends Error {
  name = "SandboxRateLimitError";
}

/** `runOrThrow`'s non-zero exit, with E2B's "exit status N" message and the result. */
export class SandboxExitError extends Error {
  name = "SandboxExitError";
  constructor(readonly result: RunResult) {
    super(`exit status ${result.exitCode}`);
  }
}

/** A command, a request or the sandbox itself ran out of time. */
export class SandboxTimeoutError extends Error {
  name = "SandboxTimeoutError";
}
