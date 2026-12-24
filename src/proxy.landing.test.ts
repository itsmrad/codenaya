import { createSign } from "node:crypto";
import { NextRequest, type NextFetchEvent } from "next/server";
import { describe, expect, it, vi } from "vitest";

// Clerk itself runs here and really checks sessions, against a throwaway key it fetches from a stubbed API.
const { privateKey } = await vi.hoisted(async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = `pk_live_${btoa("clerk.example.com$")}`;
  process.env.CLERK_SECRET_KEY = "sk_live_test";
  const key = { ...publicKey.export({ format: "jwk" }), kid: "ins_test", alg: "RS256", use: "sig" };
  vi.stubGlobal("fetch", async () => Response.json({ keys: [key] }));
  return { privateKey };
});
vi.mock("@/features/admin/server/require-admin", () => ({ adminOrNull: vi.fn(async () => null) }));
vi.mock("@/features/projects/server/owner-preview", () => ({ ownerPreviewProject: vi.fn(async () => null) }));
import proxy from "./proxy";

const HTML = "text/html,application/xhtml+xml,*/*;q=0.8";
const now = () => Math.floor(Date.now() / 1000);

const sessionToken = (expiresAt: number, claims = {}) => {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${part({ alg: "RS256", typ: "JWT", kid: "ins_test" })}.${part({
    iss: "https://clerk.example.com", sub: "user_1", sid: "sess_1", iat: expiresAt - 60, nbf: expiresAt - 60, exp: expiresAt, ...claims,
  })}`;
  return `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(privateKey, "base64url")}`;
};
const session = (expiresAt: number, claims = {}) => `__session=${sessionToken(expiresAt, claims)}; __client_uat=${expiresAt - 60}`;

const visit = async (path: string, { cookie = "", headers = {} }: { cookie?: string; headers?: Record<string, string> } = {}) => {
  const request = new NextRequest(`https://codenaya.com${path}`, {
    headers: { accept: HTML, "sec-fetch-dest": "document", ...(cookie && { cookie }), ...headers },
  });
  const response = (await proxy(request, {} as NextFetchEvent)) as Response;
  // Clerk also passes a request on by "rewriting" it to its own address.
  const rewrite = response.headers.get("x-middleware-rewrite");
  return {
    status: response.status,
    serves: rewrite && new URL(rewrite).pathname + new URL(rewrite).search,
    location: response.headers.get("location"),
    cacheControl: response.headers.get("cache-control"),
  };
};
/** What the App Router sends when it prefetches or opens a link. */
const routerFetch = { accept: "*/*", "sec-fetch-dest": "empty", rsc: "1" };

describe("the home page", () => {
  it("is the prerendered landing page for a signed-out visitor, and never cached", async () => {
    expect(await visit("/")).toEqual({
      status: 200,
      serves: "/landing",
      location: null,
      cacheControl: "private, no-cache, no-store, max-age=0, must-revalidate",
    });
    expect((await visit("/?import=owner/repo")).serves).toBe("/landing");
  });

  it("is left to the page itself for a signed-in visitor", async () => {
    const cookie = session(now() + 60);
    expect(await visit("/", { cookie })).toMatchObject({ status: 200, serves: "/", location: null });
    expect(await visit("/?import=owner/repo", { cookie })).toMatchObject({ status: 200, serves: "/?import=owner/repo", location: null });
  });

  it("refreshes an expired session before deciding", async () => {
    for (const cookie of [session(now() - 600), `__client_uat=${now() - 600}`]) {
      const response = await visit("/", { cookie });
      expect(response.status).toBe(307);
      expect(response.location).toMatch(/^https:\/\/clerk\.example\.com\/v1\/client\/handshake\?/);
      expect(response.serves).toBeNull();
    }
  });

  it("does not trust a session cookie Clerk did not sign", async () => {
    const [header, payload] = sessionToken(now() + 60).split(".");
    // Without __client_uat, Clerk redirects to its handshake before our code runs.
    const cookie = `__session=${header}.${payload}.AAAA; __client_uat=${now()}`;
    expect(await visit("/", { cookie })).toMatchObject({ status: 200, serves: "/landing", location: null });
  });

  it("is the landing page for a session Clerk still holds as pending", async () => {
    const cookie = session(now() + 60, { v: 2, sts: "pending" });
    expect(await visit("/", { cookie })).toMatchObject({ status: 200, serves: "/landing", location: null });
  });

  it("leaves the router's own fetches to the page, signed out, in or expired", async () => {
    for (const cookie of ["", session(now() + 60), session(now() - 600)]) {
      expect(await visit("/", { cookie, headers: routerFetch })).toMatchObject({ status: 200, serves: "/", location: null });
    }
  });

  it("has one address: the static route redirects to it for everyone", async () => {
    for (const cookie of ["", session(now() + 60)]) {
      expect(await visit("/landing", { cookie })).toMatchObject({ status: 308, location: "https://codenaya.com/" });
    }
  });
});

describe("other routes", () => {
  it.each([
    ["/pricing", { status: 200, serves: "/pricing", location: null }],
    ["/landing-page", { status: 200, serves: "/landing-page", location: null }],
    ["/api/messages", { status: 200, serves: "/api/messages", location: null }],
    ["/s/abc", { status: 308, serves: null, location: "https://codenaya.com/preview/abc" }],
    ["/preview/not-a-token", { status: 404, serves: "/404" }],
    ["/p/mine/preview", { status: 404, serves: "/404" }],
    ["/admin", { status: 404, serves: "/404" }],
  ])("%s answers a signed-out page load as before", async (path, expected) => {
    expect(await visit(path)).toMatchObject(expected);
  });
});
