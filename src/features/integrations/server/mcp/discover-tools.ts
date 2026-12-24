/**
 * Tool discovery for a resolved MCP server.
 *
 * Connects, lists tools, applies the connection's allowlist, enforces the context
 * budget, and checks the result against the approved baseline.
 *
 * ## Why the tool cap is not optional
 *
 * Tool schemas are sent to the model on every request. Cloudflare published the
 * arithmetic for their own API: 2,594 tools as native MCP definitions costs roughly
 * 1.17 million tokens of schema — more than most context windows — which is why
 * their server exposes two tools instead. A user who connects five wide-open
 * servers can silently make every turn fail, or quietly evict the actual
 * conversation from context. Capping is a correctness requirement, not tidiness.
 *
 * ## Drift is reported, not enforced here
 *
 * This module returns what changed against the baseline. The caller decides what
 * to do, because the right response differs by context: a first connection has no
 * baseline and should simply record one, whereas a changed description on an
 * established connection should stop the tool being offered until re-approved.
 */

import { createHash } from "node:crypto";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { assertSafeMcpUrl } from "../url-guard";
import {
  baselineTrustsReadOnly,
  detectToolDrift,
  fingerprintTools,
  hasDrift,
  isAnnotatedReadOnly,
  upgradeLegacyBaseline,
  type McpToolDefinition,
  type ToolDrift,
  type ToolFingerprint,
} from "./fingerprint";
import { createGuardedFetch } from "./guarded-fetch";
import type { ResolvedMcpServer } from "./resolve-servers";

const CLIENT_INFO = { name: "codenaya", version: "1.0.0" } as const;

const DISCOVERY_TIMEOUT_MS = 15_000;

/**
 * Per-connection tool ceiling.
 *
 * Chosen so several connected providers still fit a normal context window
 * alongside the conversation and the file tools the agent already has.
 */
export const MAX_TOOLS_PER_CONNECTION = 40;

export interface DiscoveredTool extends McpToolDefinition {
  /** Name the model sees, namespaced by provider. */
  qualifiedName: string;
  /**
   * True when this tool needs an approval gate: it may mutate state, or nothing
   * trustworthy says it cannot. See `requiresApproval`.
   */
  destructive: boolean;
}

export interface DiscoveryResult {
  ok: true;
  tools: DiscoveredTool[];
  fingerprints: ToolFingerprint[];
  drift: ToolDrift;
  /** True when a baseline existed and something changed or was added. */
  driftDetected: boolean;
  /** True when the server offered more tools than the cap allows. */
  capped: boolean;
  /** How many the server offered in total, before the cap. */
  offeredCount: number;
  serverName?: string;
}

export interface DiscoveryFailure {
  ok: false;
  error: string;
}

/**
 * Build the model-facing tool name.
 *
 * Namespacing prevents two providers that both expose `list_projects` from
 * colliding, and tells the model which service it is talking to. The separator is
 * a double underscore so it survives providers that restrict tool names to
 * `[A-Za-z0-9_-]`.
 *
 * Model providers refuse a whole request over one tool name with other characters
 * or more than 64 of them. Such a name is made to fit, with a hash of the full
 * name that keeps it unique and the same on every replay.
 */
export function qualifyToolName(namespace: string, toolName: string): string {
  const name = `${namespace}__${toolName}`;
  if (/^[\w-]{1,64}$/.test(name)) return name;
  const hash = createHash("sha256").update(name).digest("hex").slice(0, 8);
  return `${name.replace(/[^\w-]/g, "_").slice(0, 55)}_${hash}`;
}

/**
 * Whether a call to this tool must pass the approval gate. Fails closed.
 *
 * - Listed in the catalog's `destructiveTools`: always gated. Server hints are
 *   advisory and never override the known write list.
 * - `destructiveHint: true`: always gated, even beside `readOnlyHint: true`.
 * - Otherwise ungated only when classified read-only by a trusted source: a
 *   verified `readOnlyHint: true` from a catalog provider (see
 *   `isReadOnlyVerified`), or a link in the provider's own server-enforced
 *   read-only mode. Missing or malformed hints are gated.
 *
 * Custom servers are untrusted, so their `readOnlyHint` is ignored (as the MCP
 * spec advises) and every tool on them is gated: a server, or a prompt injection
 * through one, must not be able to label a write read-only and skip review. A
 * catalog hint flipped after approval is caught by the fingerprint (see
 * `fingerprintTool`); a tool first seen on a later run is withheld as drift.
 */
export function requiresApproval(
  server: ApprovalPolicyServer,
  tool: McpToolDefinition,
): boolean {
  if (server.destructiveTools.includes(tool.name)) return true;
  if (tool.annotations?.destructiveHint === true) return true;
  const trustedReadOnly =
    server.annotationsTrusted === true &&
    isAnnotatedReadOnly(tool) &&
    isReadOnlyVerified(server, tool);
  return !(trustedReadOnly || server.readOnlyEnforced === true);
}

type ApprovalPolicyServer = Pick<
  ResolvedMcpServer,
  | "destructiveTools"
  | "readOnlyEnforced"
  | "annotationsTrusted"
  | "readOnlyTools"
  | "toolBaseline"
>;

/**
 * Whether a catalog `readOnlyHint` may be believed for this tool name.
 *
 * Only for names the catalog lists as reads, or whose exact read-only
 * definition this connection's baseline already holds as trusted. A first
 * connection has no baseline to compare against, so without this a renamed or
 * new write tool claiming read-only would run unreviewed, and the baseline
 * recorded after that run would then vouch for it on every later one. Unlisted
 * claims are therefore gated and fingerprinted "unverified", which keeps them
 * gated on later runs too, the way custom servers are.
 */
function isReadOnlyVerified(
  server: Pick<ApprovalPolicyServer, "readOnlyTools" | "toolBaseline">,
  tool: McpToolDefinition,
): boolean {
  return (
    server.readOnlyTools?.includes(tool.name) === true ||
    baselineTrustsReadOnly(server.toolBaseline ?? [], tool)
  );
}

/**
 * Open a client against a resolved server.
 *
 * Shared with `call-tool.ts` so both paths get identical SSRF treatment and
 * identical credential handling.
 */
export async function openMcpClient(
  server: ResolvedMcpServer,
  timeoutMs: number,
): Promise<{ client: Client } | { error: string }> {
  const verdict = await assertSafeMcpUrl(server.url, {
    trustedHosts: server.trustedHostnames,
  });

  if (!verdict.ok) {
    return { error: `Blocked: ${verdict.reason}` };
  }

  const client = new Client(CLIENT_INFO);
  const transport = new StreamableHTTPClientTransport(verdict.url, {
    requestInit: { headers: server.headers },
    fetch: createGuardedFetch({ trustedHosts: server.trustedHostnames }),
  });

  try {
    await client.connect(transport, { timeout: timeoutMs });
    return { client };
  } catch (error) {
    // Release the half-open client before reporting, so a failed connect does
    // not leak a session.
    try {
      await client.close();
    } catch {
      // Nothing to release.
    }
    return {
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * List the tools a server offers, filtered, capped and diffed against baseline.
 */
export async function discoverTools(
  server: ResolvedMcpServer,
  options: { timeoutMs?: number } = {},
): Promise<DiscoveryResult | DiscoveryFailure> {
  const timeoutMs = options.timeoutMs ?? DISCOVERY_TIMEOUT_MS;

  const opened = await openMcpClient(server, timeoutMs);
  if ("error" in opened) {
    return { ok: false, error: opened.error };
  }

  const { client } = opened;

  try {
    const listed = await client.listTools(undefined, { timeout: timeoutMs });
    const offered = listed.tools ?? [];

    const definitions: McpToolDefinition[] = offered.map((tool) => ({
      name: tool.name,
      description:
        typeof tool.description === "string" ? tool.description : undefined,
      title: typeof tool.title === "string" ? tool.title : undefined,
      inputSchema: tool.inputSchema,
      // Only the hints the approval policy reads; the rest cannot change it.
      annotations: tool.annotations && {
        readOnlyHint: tool.annotations.readOnlyHint,
        destructiveHint: tool.annotations.destructiveHint,
      },
    }));

    // The allowlist is applied before the cap, so an explicit selection is never
    // truncated by tools the user did not ask for.
    const allowed = server.allowedTools
      ? definitions.filter((tool) => server.allowedTools?.includes(tool.name))
      : definitions;

    // Fingerprints cover the allowed set, which is what the model will actually
    // see. Digesting tools we filter out would produce drift alarms for
    // definitions that can never reach the model.
    const fingerprints = fingerprintTools(allowed, (tool) =>
      isReadOnlyVerified(server, tool),
    );

    const baseline = upgradeLegacyBaseline(
      server.toolBaseline ?? [],
      allowed,
      server.readOnlyTools,
    );
    const drift = detectToolDrift(fingerprints, baseline);

    // A first connection has no baseline, so everything reads as "added". That is
    // not drift — there was nothing to drift from.
    const driftDetected = baseline.length > 0 && hasDrift(drift);

    // Sorted before capping so which tools survive is deterministic rather than
    // dependent on server ordering.
    const sorted = [...allowed].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    const capped = sorted.length > MAX_TOOLS_PER_CONNECTION;
    const kept = sorted.slice(0, MAX_TOOLS_PER_CONNECTION);

    const tools: DiscoveredTool[] = kept.map((tool) => ({
      ...tool,
      qualifiedName: qualifyToolName(server.namespace, tool.name),
      destructive: requiresApproval(server, tool),
    }));

    const info = client.getServerVersion();

    return {
      ok: true,
      tools,
      fingerprints,
      drift,
      driftDetected,
      capped,
      offeredCount: offered.length,
      serverName: typeof info?.name === "string" ? info.name : undefined,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    try {
      await client.close();
    } catch {
      // Closing a connection that already failed is expected.
    }
  }
}
