// The document and the sign-in that points to it, over the real SDK and a stubbed authorization server.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const net = vi.hoisted(() => ({ requests: [] as { url: string; body: string }[], supported: true as boolean | undefined }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("@/features/integrations/server/mcp/guarded-fetch", () => ({
  createGuardedFetch: () => async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    net.requests.push({ url, body: String(init?.body ?? "") });
    if (url.includes("/.well-known/oauth-protected-resource")) {
      return Response.json({ resource: "https://mcp.example.com/mcp", authorization_servers: ["https://auth.example.com"] });
    }
    if (url.includes("/.well-known/oauth-authorization-server")) {
      return Response.json({
        issuer: "https://auth.example.com",
        authorization_endpoint: "https://auth.example.com/authorize",
        token_endpoint: "https://auth.example.com/token",
        registration_endpoint: "https://auth.example.com/register",
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
        client_id_metadata_document_supported: net.supported,
      });
    }
    if (url.endsWith("/register")) return Response.json({ client_id: "registered", redirect_uris: [CALLBACK] }, { status: 201 });
    if (url.endsWith("/token")) return Response.json({ access_token: "access", token_type: "bearer" });
    return new Response(null, { status: 404 });
  },
}));

import { completeOAuthFlow, refreshOAuthTokens, startOAuthFlow } from "@/features/integrations/server/oauth/flow";
import type { ProviderDefinition } from "@/features/integrations/types";

import { GET } from "./route";

const CALLBACK = "https://app.example.test/api/integrations/oauth/callback";
const DOCUMENT = "https://app.example.test/api/integrations/oauth/client-metadata";
const provider: ProviderDefinition = {
  id: "example",
  displayName: "Example",
  description: "A provider for tests.",
  category: "Dev tools",
  logo: "/integrations/github.svg",
  mcpUrl: "https://mcp.example.com/mcp",
  authModes: ["oauth"],
  trustedHostnames: ["mcp.example.com"],
  trustedAuthorizationServerOrigins: ["https://auth.example.com"],
  supportsReadOnly: false,
  scope: { queryParams: [], headers: [] },
  destructiveTools: [],
};
const start = async (redirectUri = CALLBACK) => {
  const started = await startOAuthFlow({ provider, redirectUri });
  if (!started.ok) throw new Error(started.error);
  return started.start;
};
const registered = () => net.requests.some(({ url }) => url.endsWith("/register"));

beforeEach(() => {
  net.requests = [];
  net.supported = true;
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("INTEGRATIONS_REDIRECT_URI", CALLBACK);
  vi.stubEnv("OAUTH_CLIENT_METADATA", "true");
});
afterEach(() => vi.unstubAllEnvs());

it("serves a document whose client id is its own address", async () => {
  const response = await GET();
  expect(response.headers.get("Content-Type")).toContain("application/json");
  expect(await response.json()).toEqual({
    client_id: DOCUMENT,
    client_name: "Codenaya",
    client_uri: "https://app.example.test",
    logo_uri: "https://app.example.test/apple-icon.png",
    redirect_uris: [CALLBACK],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
});

it("signs in with that address, and registers no client, where the server takes it", async () => {
  const flow = await start();
  expect(new URL(flow.authorizationUrl).searchParams.get("client_id")).toBe(DOCUMENT);
  expect(new URL(flow.authorizationUrl).searchParams.get("redirect_uri")).toBe(CALLBACK);
  const done = await completeOAuthFlow({ ...flow, provider, redirectUri: CALLBACK, authorizationCode: "code" });
  expect(done.ok).toBe(true);
  expect(new URLSearchParams(net.requests.at(-1)!.body).get("client_id")).toBe(DOCUMENT);
  expect(registered()).toBe(false);
});

it.each([undefined, "", "false"])("serves the document but registers a client as before while OAUTH_CLIENT_METADATA is %s", async (value) => {
  vi.stubEnv("OAUTH_CLIENT_METADATA", value);
  expect((await GET()).status).toBe(200);
  const { clientInformation } = await start();
  expect(clientInformation.client_id).toBe("registered");
  const { body } = net.requests.find(({ url }) => url.endsWith("/register"))!;
  expect(JSON.parse(body).client_uri).toBe("https://app.example.test");
});

it("still refreshes a connection made with the document after it is turned off", async () => {
  const flow = await start();
  vi.stubEnv("OAUTH_CLIENT_METADATA", undefined);
  const refreshed = await refreshOAuthTokens({ ...flow, provider, refreshToken: "refresh" });
  expect(refreshed.ok).toBe(true);
  const sent = new URLSearchParams(net.requests.at(-1)!.body);
  expect(sent.get("grant_type")).toBe("refresh_token");
  expect(sent.get("client_id")).toBe(DOCUMENT);
  expect(registered()).toBe(false);
  // The service may read it again.
  expect((await GET()).status).toBe(200);
});

it.each([false, undefined])("registers a client as before where the server says %s", async (supported) => {
  net.supported = supported;
  expect((await start()).clientInformation.client_id).toBe("registered");
  expect(registered()).toBe(true);
});

it.each([
  ["a preview deployment", "preview", CALLBACK],
  ["local development", undefined, "http://localhost:3000/api/integrations/oauth/callback"],
  ["an address without https", "production", "http://localhost:3000/api/integrations/oauth/callback"],
])("registers a client and serves no document on %s", async (_, env, redirectUri) => {
  vi.stubEnv("VERCEL_ENV", env);
  vi.stubEnv("INTEGRATIONS_REDIRECT_URI", redirectUri);
  expect((await start(redirectUri)).clientInformation.client_id).toBe("registered");
  expect((await GET()).status).toBe(404);
});
