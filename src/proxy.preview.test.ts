import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), owned: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({
  clerkMiddleware: (handler: (auth: unknown, request: unknown) => unknown) => (request: unknown) => handler(mocks.auth, request),
  createRouteMatcher: () => () => false,
}));
vi.mock("@/features/admin/server/require-admin", () => ({ adminOrNull: vi.fn() }));
vi.mock("@/features/projects/server/owner-preview", () => ({ ownerPreviewProject: mocks.owned }));
import proxy from "./proxy";

const invoke = (request: NextRequest) => proxy(request, {} as never);
beforeEach(() => {
  vi.resetAllMocks();
  mocks.auth.mockResolvedValue({ userId: "viewer" });
});

describe("owner preview page access", () => {
  it("returns an HTTP 404 for non-owners before streaming the page", async () => {
    mocks.owned.mockResolvedValue(null);
    const response = await invoke(new NextRequest("https://codenaya.com/p/victim/preview"));
    expect(response?.status).toBe(404);
    expect(mocks.owned).toHaveBeenCalledWith("victim", { userId: "viewer" });
  });

  it("returns 404 when signed out", async () => {
    mocks.auth.mockResolvedValue({ userId: null });
    mocks.owned.mockResolvedValue(null);
    const response = await invoke(new NextRequest("https://codenaya.com/p/mine/preview"));
    expect(response?.status).toBe(404);
  });

  it("lets the owner reach the page", async () => {
    mocks.owned.mockResolvedValue({ project: { name: "Mine" }, userId: "viewer" });
    expect(await invoke(new NextRequest("https://codenaya.com/p/mine/preview"))).toBeUndefined();
  });
});
