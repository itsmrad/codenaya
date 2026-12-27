import { AsyncLocalStorage } from "node:async_hooks";

import {
  type ApiClient,
  AuthenticationError,
  CommandExitError,
  RateLimitError,
  Sandbox as E2bSandbox,
  SandboxNotFoundError as E2bSandboxNotFoundError,
  TimeoutError,
} from "e2b";

import { forAccount } from "./account";
import { templateBuilder } from "./e2b-templates";
import { sharedTimeout } from "./helpers";
import { accountKey } from "./ids";
import {
  type ConnectedE2b,
  type CreateOptions,
  type ListedSandbox,
  type RequestOptions,
  type Sandbox,
  SandboxAccountBlockedError,
  SandboxConfigError,
  SandboxImageNotFoundError,
  SandboxKeyRejectedError,
  SandboxNotFoundError,
  type SandboxProvider,
  SandboxRateLimitError,
  SandboxTimeoutError,
  SandboxUnreachableError,
  type TaggedProvider,
  type TemplateBuilder,
} from "./types";

const seamErrorFor = (error: unknown) => {
  if (error instanceof AuthenticationError) return SandboxConfigError;
  if (error instanceof RateLimitError) return SandboxRateLimitError;
  if (error instanceof TimeoutError) return SandboxTimeoutError;
  if (error instanceof E2bSandboxNotFoundError) return SandboxNotFoundError;
};

/** Translates E2B's errors into the seam's; anything else is rethrown as is. */
export const fromE2bError = (error: unknown): unknown => {
  const SeamError = seamErrorFor(error);
  return SeamError ? new SeamError(error instanceof Error ? error.message : String(error), { cause: error }) : error;
};

/**
 * What a request was for, since E2B types neither a 403 nor most 404s: a create, one sandbox
 * by its id, that sandbox's kill, or its own daemon ("envd"), which never sees the account's key.
 */
type Scope = "create" | "sandbox" | "kill" | "envd";
export type Call = <T>(request: () => Promise<T>, scope?: Scope) => Promise<T>;

/** For our own account. */
const callOurs: Call = async (request) => {
  try {
    return await request();
  } catch (error) {
    throw fromE2bError(error);
  }
};

/** `status` is the failed response's; a command's is missing, as its client doesn't log it. */
const userErrorFor = (error: unknown, message: string, scope?: Scope, status = 0) => {
  if (status === 429) return SandboxRateLimitError;
  if (scope === "envd") {
    if (message.startsWith("[unavailable] HTTP 429") || message.includes("[resource_exhausted]")) return SandboxRateLimitError;
    // E2B reads a 429, 502, 503 or 504 as a sandbox that is gone or timed out, which none of them proves.
    if ([502, 503, 504].includes(status) || message.startsWith("[unavailable]") || error instanceof E2bSandboxNotFoundError) {
      return SandboxUnreachableError;
    }
  } else {
    if (status === 401) return SandboxKeyRejectedError;
    if (status === 403) return SandboxAccountBlockedError;
    if (status === 404 && scope === "create") return SandboxImageNotFoundError;
    // `forAccount` reads the sandbox after every kill, so a kill's 404 needs no proof of its own.
    if (status === 404 && scope === "kill") return SandboxNotFoundError;
    // A 404 without E2B's own code can be a proxy's, which says nothing about the sandbox.
    if (status === 404 && scope === "sandbox" && !(error instanceof E2bSandboxNotFoundError)) return SandboxUnreachableError;
    if (status >= 500) return SandboxUnreachableError;
  }
  const known = seamErrorFor(error);
  if (known) return known;
  // A request that ran out of time, never connected or was cut off: fetch's own errors, which envd's
  // client passes on only as text.
  if (message.endsWith("The operation was aborted due to timeout")) return SandboxTimeoutError;
  if (message.endsWith("fetch failed") || /^(\[\w+\] )?terminated$/.test(message)) return SandboxUnreachableError;
  return Error;
};

/**
 * For a user's account. No `cause`: E2B's error text is the server's, so it could echo the
 * key, and callers log whole errors.
 */
const fromUserE2bError = (apiKey: string, error: unknown, scope?: Scope, status?: number) => {
  // A command's exit, which `run` turns into its result.
  if (error instanceof CommandExitError) return error;
  let message = error instanceof Error ? error.message : String(error);
  const SeamError = userErrorFor(error, message, scope, status);
  // Without a body the SDK fails later, on the data it expected.
  if (status && scope !== "envd" && !seamErrorFor(error) && !message.startsWith(`${status}: `)) message = noReason(status);
  // E2B's own text here is that the sandbox is probably not running.
  if (scope === "envd" && error instanceof E2bSandboxNotFoundError) message = "E2B did not answer the command";
  return new SeamError(message.replaceAll(apiKey, "[key]"));
};

const noReason = (status: number) => `${status}: E2B gave no reason`;

/**
 * The status of the user's request now running, if it failed. The SDK drops an error whose
 * response has no body, so a failed kill, list or read would pass for a success; its logger is
 * the only thing it always tells. Kept per request, since one sandbox's requests share a logger.
 */
const failedRequest = new AsyncLocalStorage<{ status?: number }>();
const statusLogger = {
  error: (_message: string, status: number) => {
    const request = failedRequest.getStore();
    if (request) request.status = status;
  },
};

/**
 * The SDK reads a 200 without a list (empty, or JSON null) as an empty list, which would pass for a
 * good key or for nothing left to stop. For a user's request it counts as a gateway's failure.
 */
const listOnly = <P extends object>(pages: P): P => {
  // The SDK keeps the response to itself. A mocked one has no client.
  (pages as { client?: ApiClient }).client?.api.use({
    onResponse: async ({ response }) => {
      const request = failedRequest.getStore();
      if (request && response.ok && !(await response.clone().text()).trimStart().startsWith("[")) request.status = 502;
      return undefined;
    },
  });
  return pages;
};

/**
 * The SDK reads these on every request, and no option turns them off: our token would go out
 * with the user's key, or their sandbox's traffic to our URL or to localhost.
 */
const assertNothingAmbient = () => {
  if (process.env.E2B_ACCESS_TOKEN || process.env.E2B_SANDBOX_URL || process.env.E2B_DEBUG?.toLowerCase() === "true") {
    throw new SandboxConfigError("A connected E2B account can't be used while E2B_ACCESS_TOKEN, E2B_SANDBOX_URL or E2B_DEBUG is set");
  }
};

/** For a user's account. */
const callAs = (apiKey: string): Call => async (request, scope) => {
  assertNothingAmbient();
  const failed: { status?: number } = {};
  try {
    const result = await failedRequest.run(failed, request);
    // `false` is how the SDK reports a 404 on a delete, the one failure it means to resolve on.
    const isMissing = failed.status === 404 && (result as unknown) === false;
    if (failed.status && !isMissing) throw new Error(noReason(failed.status));
    return result;
  } catch (error) {
    throw fromUserE2bError(apiKey, error, scope, failed.status);
  }
};

/** Snapshots need envd 0.5.0 or later in the template. */
const supportsSnapshots = (version: string) => {
  const [major, minor] = version.split(".").map(Number);
  return major > 0 || minor >= 5;
};

/** The seam's view of an E2B sandbox. */
export const fromE2bSandbox = (sandbox: E2bSandbox, call: Call = callOurs): Sandbox => ({
  provider: "e2b",
  id: sandbox.sandboxId,
  run: (command, opts) =>
    // No options means E2B's defaults, as a direct `commands.run(command)` gets.
    call(() => (opts ? sandbox.commands.run(command, opts) : sandbox.commands.run(command)), "envd").catch((error: unknown) => {
      // E2B throws on a non-zero exit; the seam reports it as a result.
      if (error instanceof CommandExitError) {
        return { exitCode: error.exitCode, stdout: error.stdout, stderr: error.stderr };
      }
      throw error;
    }),
  start: async (command, opts) => {
    // timeoutMs 0: E2B would otherwise kill the command after its default 60s.
    const handle = await call(() => sandbox.commands.run(command, { ...opts, background: true as const, timeoutMs: 0 }), "envd");
    return { pid: handle.pid };
  },
  writeFiles: async (files, opts) => {
    // E2B creates the parent directories of a batch write.
    if (files.length) await call(() => (opts ? sandbox.files.write(files, opts) : sandbox.files.write(files)), "envd");
  },
  readFile: ((path: string, format: "text" | "bytes", opts?: RequestOptions) =>
    call<string | Uint8Array>(() =>
      format === "bytes"
        ? sandbox.files.read(path, { ...opts, format: "bytes" })
        : sandbox.files.read(path, { ...opts, format: "text" }),
      "envd",
    )) as Sandbox["readFile"],
  previewUrl: async (port) => `https://${sandbox.getHost(port)}`,
  info: async (opts) => {
    const { metadata, endAt, envdVersion } = await call(() => sandbox.getInfo(opts), "sandbox");
    return { metadata, endAt, canSnapshot: envdVersion ? supportsSnapshots(envdVersion) : undefined };
  },
  kill: async (opts) => {
    await call(() => sandbox.kill(opts), "kill");
  },
  // envd's own list: each command's root process, with the envs it was started with.
  listCommands: (opts) => call(() => (opts ? sandbox.commands.list(opts) : sandbox.commands.list()), "envd"),
  killCommand: (pid, opts) => call(() => sandbox.commands.kill(pid, opts), "envd"),
});

/** Sandbox lifetime cap on the E2B plan we run on. */
const E2B_MAX_SESSION_MS = 60 * 60 * 1000;

/**
 * The Node 22 template `npm run e2b:template` builds, used when E2B_TEMPLATE is unset.
 * Never `base`: it ships Node 20.9, too old for Vite 7 (#178).
 */
export const DEFAULT_E2B_TEMPLATE = "codenaya-node22";

/** Page after page. `timeout` is read outside `call`, which would retype its error. */
async function* everyPage<T>(
  call: Call,
  timeout: () => number | undefined,
  open: (opts: { requestTimeoutMs?: number; nextToken?: string }) => { nextItems(): Promise<T[]>; readonly nextToken: string | undefined },
) {
  let nextToken: string | undefined;
  do {
    const requestTimeoutMs = timeout();
    const page = await call(async () => {
      const pages = listOnly(open({ requestTimeoutMs, nextToken }));
      return { items: await pages.nextItems(), nextToken: pages.nextToken };
    });
    yield page.items;
    nextToken = page.nextToken;
  } while (nextToken);
}

/** Which account an E2B provider opens, and what differs between ours and a user's. */
interface E2bAccount {
  /** Sent with every request, over anything the caller passes. */
  connection: { apiKey: string; domain?: string; apiUrl?: string; logger?: typeof statusLogger };
  call: Call;
  imageFor(image?: string): string;
  /** Whether `deleteSnapshot` may go ahead; absent means always. */
  isSnapshot?(id: string, timeout: () => number | undefined): Promise<boolean>;
}

const e2bProvider = ({ connection, call, imageFor, isSnapshot }: E2bAccount): TaggedProvider => {
  const wrap = (sandbox: E2bSandbox) => fromE2bSandbox(sandbox, call);
  const create = (from: string, { timeoutMs, metadata, requestTimeoutMs, localHostHeader, pauseOnTimeout, publicPorts }: Omit<CreateOptions, "image">) =>
    call(
      () =>
        E2bSandbox.create(from, {
          ...connection,
          timeoutMs,
          metadata,
          requestTimeoutMs,
          ...((localHostHeader || publicPorts) && {
            network: {
              ...(localHostHeader && { maskRequestHost: "localhost:${PORT}" }),
              ...(publicPorts && { allowPublicTraffic: true }),
            },
          }),
          // Said out loud, though it is the SDK's default: without it anyone could run commands through its control port.
          ...(publicPorts && { secure: true }),
          // Without auto-resume: a request from the internet must not wake it.
          ...(pauseOnTimeout && { lifecycle: { onTimeout: "pause" as const, autoResume: false } }),
        }),
      "create",
    ).then(wrap);
  // GET-only; connect would extend the timeout or resume a paused sandbox.
  const fullInfo = (id: string, opts?: RequestOptions) => call(() => E2bSandbox.getFullInfo(id, { ...opts, ...connection }), "sandbox");

  return {
    id: "e2b",
    maxSessionMs: E2B_MAX_SESSION_MS,
    create: async ({ image, ...opts }) => create(imageFor(image), opts),
    connect: (id, opts) => call(() => E2bSandbox.connect(id, { ...opts, ...connection }), "sandbox").then(wrap),
    readMetadata: async (id, opts) => (await fullInfo(id, opts)).metadata,
    inspect: async (id, opts) => {
      const info = await fullInfo(id, opts);
      if (info.state !== "running" || info.endAt.getTime() <= Date.now()) throw new SandboxNotFoundError("Preview is not running");
      const sandbox = await call(async () => new E2bSandbox({ ...opts, ...connection, sandboxId: id,
        envdVersion: info.envdVersion, envdAccessToken: info.envdAccessToken, sandboxDomain: info.sandboxDomain,
      }));
      return { ...wrap(sandbox), metadata: info.metadata };
    },
    list: async ({ metadata, limit, requestTimeoutMs }) => {
      const running = await call(() =>
        listOnly(E2bSandbox.list({ ...connection, requestTimeoutMs, limit, query: { metadata, state: ["running"] } })).nextItems(),
      );
      return running.map(({ sandboxId, metadata, endAt }) => ({ id: sandboxId, metadata, endAt }));
    },
    listEvery: async (metadata, opts) => {
      const found: ListedSandbox[] = [];
      const pages = everyPage(call, sharedTimeout(opts?.requestTimeoutMs), (page) =>
        E2bSandbox.list({ ...connection, ...page, query: { metadata, state: ["running", "paused"] } }));
      for await (const page of pages) {
        found.push(...page.map(({ sandboxId, metadata, endAt }) => ({ id: sandboxId, metadata, endAt })));
      }
      return found;
    },
    kill: (id, opts) => call(() => E2bSandbox.kill(id, { ...opts, ...connection }), "kill"),
    pause: async (id, opts) => {
      await call(() => E2bSandbox.pause(id, { ...opts, ...connection }), "sandbox");
    },
    // By id, not through the handle E2B gave us: `forAccount` returns copies of our handles.
    snapshot: async (sandbox, opts) => {
      const account = accountKey(sandbox.provider, sandbox.account);
      if (account !== "e2b") throw new Error(`Not a sandbox of this E2B account: ${account}`);
      return (await call(() => E2bSandbox.createSnapshot(sandbox.id, { ...opts, ...connection }), "sandbox")).snapshotId;
    },
    createFromSnapshot: (snapshotId, opts) => create(snapshotId, opts),
    deleteSnapshot: async (snapshotId, opts) => {
      if (!isSnapshot) return call(() => E2bSandbox.deleteSnapshot(snapshotId, { ...opts, ...connection }));
      const timeout = sharedTimeout(opts?.requestTimeoutMs);
      if (!(await isSnapshot(snapshotId, timeout))) return false;
      return call(() => E2bSandbox.deleteSnapshot(snapshotId, { ...opts, ...connection, requestTimeoutMs: timeout() }));
    },
  };
};

/** The adapter for our own account. `apiKey` is read by the registry per request. */
export const createE2bProvider = (apiKey: string): SandboxProvider =>
  e2bProvider({
    connection: { apiKey },
    call: callOurs,
    // Read per call, like project-sandbox's SANDBOX_TEMPLATE (which also warns once when it is unset).
    imageFor: (image) => image ?? (process.env.E2B_TEMPLATE?.trim() || DEFAULT_E2B_TEMPLATE),
  });

/** E2B's public defaults, which the SDK would otherwise take from E2B_DOMAIN and E2B_API_URL. */
const E2B_PUBLIC = { domain: "e2b.app", apiUrl: "https://api.e2b.app" };

/** What a user's connection holds. */
export interface UserE2bConnection {
  apiKey: string;
  /** The template built in their account, as `<template id>` or `<template id>:<build id>`; absent until it is. */
  template?: string;
}

/**
 * The adapter for a user's own key. Not exported: its sandboxes name no account, so they would
 * pass for ours. The SDK fills every empty option from our environment, so nothing here may be
 * left for it to fill.
 */
const createUserE2bProvider = ({ apiKey: key, template }: UserE2bConnection): { provider: TaggedProvider; templates: TemplateBuilder } => {
  const apiKey = key.trim();
  // Without a key the SDK uses E2B_API_KEY, ours. fetch quotes a header it can't send, key included, in its error.
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new SandboxConfigError("The connected E2B account's key is empty or malformed");
  assertNothingAmbient();
  const connection = { apiKey, ...E2B_PUBLIC, logger: statusLogger };
  const call = callAs(apiKey);

  const provider = e2bProvider({
    connection,
    call,
    imageFor: (image) => {
      // An image a caller names is one of ours, which this account doesn't have.
      if (image !== undefined) throw new SandboxConfigError("A connected E2B account creates only from its own template");
      if (!template?.trim()) throw new SandboxConfigError("The connected E2B account has no template yet");
      return template;
    },
    // E2B deletes a snapshot as a template, so an id that is not a snapshot could be a template of the user's.
    isSnapshot: async (id, timeout) => {
      for await (const page of everyPage(call, timeout, (opts) => E2bSandbox.listSnapshots({ ...connection, ...opts }))) {
        if (page.some(({ snapshotId }) => snapshotId === id)) return true;
      }
      return false;
    },
  });
  return { provider, templates: templateBuilder(connection, call) };
};

/** A user's own E2B account, as their saved connection `connectionId`. */
export const openUserE2bProvider = (connectionId: string, connection: UserE2bConnection): ConnectedE2b => {
  const { provider, templates } = createUserE2bProvider(connection);
  return { ...forAccount(provider, connectionId), templates };
};

/** Throws unless E2B takes the key: one free, read-only request, before there is a connection to open. */
export const testE2bKey = async (apiKey: string, opts: RequestOptions) => {
  // No `metadata`, not even an empty one: E2B refuses an empty filter with a 400.
  await createUserE2bProvider({ apiKey }).provider.list({ limit: 1, ...opts });
};
