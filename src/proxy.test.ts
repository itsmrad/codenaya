import { describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => vi.fn());
vi.mock("@clerk/nextjs/server", () => ({
  clerkMiddleware: vi.fn(() => clerk),
  createRouteMatcher: vi.fn(() => vi.fn()),
}));
vi.mock("@/features/admin/server/require-admin", () => ({ adminOrNull: vi.fn() }));

import { NextRequest } from "next/server";

import proxy, { config } from "./proxy";

// Next.js matches a path when ANY matcher entry matches.
const runsMiddleware = (path: string) =>
  config.matcher.some((pattern) => new RegExp(`^${pattern}$`).test(path));

describe("proxy matcher", () => {
  it("skips a bot's web address (its bearer secret is not a Clerk session), but not the owner's bot routes", () => {
    expect(runsMiddleware("/api/bot-events/k57abc")).toBe(false);
    expect(runsMiddleware("/api/bots/b1/hook")).toBe(true);
  });

  it("skips /api/inngest (Inngest verifies its own signing key)", () => {
    expect(runsMiddleware("/api/inngest")).toBe(false);
  });

  it("skips Sentry's tunnel path, and only that path", () => {
    expect(runsMiddleware("/monitoring")).toBe(false);
    for (const path of ["/monitoring-x", "/monitoring/x", "/projects/monitoring", "/api/monitoring"]) {
      expect(runsMiddleware(path), path).toBe(true);
    }
  });

  it("still runs for other API routes and pages", () => {
    expect(runsMiddleware("/api/sandbox")).toBe(true);
    expect(runsMiddleware("/api/sandbox/abc")).toBe(true);
    expect(runsMiddleware("/trpc/foo")).toBe(true);
    expect(runsMiddleware("/admin")).toBe(true);
    expect(runsMiddleware("/")).toBe(true);
  });

  it("still skips Next internals and static files", () => {
    expect(runsMiddleware("/_next/static/chunk.js")).toBe(false);
    expect(runsMiddleware("/logo.png")).toBe(false);
  });
});

describe("the answer to a ChatGPT sign-in on a local server", () => {
  const visit = (url: string) => proxy(new NextRequest(url, { headers: { host: new URL(url).host } }), {} as never);
  const path = "/api/ai-providers/chatgpt/callback?code=a%2Bb&state=s";

  it("goes from 127.0.0.1, where OpenAI sends it, to the localhost the user is signed in on", async () => {
    clerk.mockClear();
    const response = await visit(`http://127.0.0.1:3000${path}`);
    expect(response?.headers.get("location")).toBe(`http://localhost:3000${path}`);
    expect(clerk).not.toHaveBeenCalled();
  });

  it("is the only thing that moves", async () => {
    for (const url of [`http://localhost:3000${path}`, "http://127.0.0.1:3000/settings", `https://codenaya.example${path}`]) {
      clerk.mockClear();
      await visit(url);
      expect(clerk, url).toHaveBeenCalledOnce();
    }
  });
});
