import { beforeEach, describe, expect, it, vi } from "vitest";

const callMcpTool = vi.hoisted(() => vi.fn());
vi.mock("./call-tool", () => ({ callMcpTool }));

import { createMcpToolsForAgentKit } from "../../adapters/agentkit";
import { qualifyToolName } from "./discover-tools";
import type { ResolvedMcpServer } from "./resolve-servers";

const LONG = "planetscale_get_organization_billing_payment_method_history";

beforeEach(() => vi.resetAllMocks());

describe("qualifyToolName", () => {
  it.each([
    ["supabase", "list_tables", "supabase__list_tables"],
    ["netlify", "get-site", "netlify__get-site"],
    ["planetscale", "x".repeat(51), `planetscale__${"x".repeat(51)}`],
  ])("keeps a name that providers accept: %s, %s", (namespace, tool, name) => {
    expect(qualifyToolName(namespace, tool)).toBe(name);
  });

  it("makes every other name one that providers accept, each its own and the same every time", () => {
    const tools = ["docs.search", "docs/search", "docs_search", "søk", LONG, `${LONG}_2`];
    const names = tools.map((tool) => qualifyToolName("planetscale", tool));

    for (const name of names) expect(name).toMatch(/^planetscale__[a-zA-Z0-9_-]{1,51}$/);
    expect(new Set(names).size).toBe(tools.length);
    expect(tools.map((tool) => qualifyToolName("planetscale", tool))).toEqual(names);
  });
});

it("calls the server with the tool's own name", async () => {
  callMcpTool.mockResolvedValue({ text: "Found.", ok: true, redactionCount: 0, matchedRules: [], truncated: false, durationMs: 1 });
  const server = { projectConnectionId: "link_1", providerId: "custom", displayName: "Docs" } as ResolvedMcpServer;
  const [tool] = createMcpToolsForAgentKit({
    servers: [server],
    toolsByConnection: new Map([
      ["link_1", [{ name: "docs.search", qualifiedName: qualifyToolName("custom", "docs.search"), destructive: false }]],
    ]),
    knownSecrets: [],
  });

  expect(await tool.handler({}, {} as never)).toBe("Found.");
  expect(callMcpTool).toHaveBeenCalledWith(expect.objectContaining({ toolName: "docs.search" }));
});
