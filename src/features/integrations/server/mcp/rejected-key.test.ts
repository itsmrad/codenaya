import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolveMcpServers: vi.fn() }));
vi.mock("./resolve-servers", () => ({
  resolveMcpServers: mocks.resolveMcpServers,
  collectKnownSecrets: (servers: { knownSecrets: string[] }[]) => servers.flatMap(({ knownSecrets }) => knownSecrets),
}));

import { PROVIDERS } from "../../catalog";
import { buildMcpAgentTools } from "./build-agent-tools";
import { probeMcpServer } from "./probe";

// No prefix a pattern could know: the vendor names none for agent keys.
const KEY = "agentkey-never-shown-4242";
const { mcpUrl: url, trustedHostnames, displayName } = PROVIDERS.stripe;
const headers = { Authorization: `Bearer ${KEY}` };
let spies: { mock: { calls: unknown[][] } }[];

/** The real MCP client against a server that refuses the key, and says it back without the word "unauthorized". */
const refuse = (status: number) => {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ error: { message: `Key ${KEY} is of a type we no longer accept` } }), {
    status,
    headers: { "WWW-Authenticate": 'Bearer resource_metadata="https://mcp.stripe.com/.well-known/oauth-protected-resource"' },
  }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

beforeEach(() => {
  spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  mocks.resolveMcpServers.mockResolvedValue({
    servers: [{
      projectConnectionId: "link", userConnectionId: "connection", providerId: "stripe", namespace: "stripe", displayName, url, headers,
      trustedHostnames, readOnly: false, writeApproved: false, destructiveTools: [], knownSecrets: [KEY], needsRefresh: false,
    }],
    problems: [],
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const expectNoKey = (result: unknown) =>
  expect(JSON.stringify([result, spies.map(({ mock }) => mock.calls)])).not.toContain(KEY);

describe("a key the provider no longer accepts", () => {
  it("asks for a reconnect during a run, and keeps the key out of warnings and logs", async () => {
    const fetch = refuse(401);
    const built = await buildMcpAgentTools({ entries: [{} as never] });
    expect(fetch).toHaveBeenCalled();
    expect(built.tools).toEqual([]);
    expect(built.reauthConnectionIds).toEqual(["connection"]);
    expect(built.warnings).toEqual(["Stripe: could not list tools (authorization rejected; reconnect this integration)."]);
    expectNoKey(built);
  });

  it("is refused as a credential in the connect form", async () => {
    refuse(401);
    const result = await probeMcpServer({ url, headers, trustedHosts: trustedHostnames });
    expect(result).toMatchObject({ ok: false, kind: "unauthorized" });
    expectNoKey(result);
  });

  it("does not ask for a reconnect when the server is only down", async () => {
    refuse(503);
    const built = await buildMcpAgentTools({ entries: [{} as never] });
    expect(built.reauthConnectionIds).toEqual([]);
    expectNoKey(built);
  });
});

it("tells people with a Stripe connection which key to use", () => {
  expect(PROVIDERS.stripe.apiKey).toMatchObject({ hint: "Agent API key", docsUrl: "https://docs.stripe.com/keys#agent-keys" });
  expect(PROVIDERS.stripe.notes).toContain("11 January 2027");
});
