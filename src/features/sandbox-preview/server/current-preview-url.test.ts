import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ list: vi.fn(), inspect: vi.fn(), dev: vi.fn(), url: vi.fn(), connected: vi.fn() }));
vi.mock("./provider/fanout", () => ({ listAll: mocks.list }));
vi.mock("./provider/registry", () => ({
  fanoutHealth: () => ({ primary: "e2b", fallbacks: [], cooldown: "cooldown" }),
  getConfiguredProviders: () => [{ id: "e2b", inspect: mocks.inspect }, { id: "test-fallback", inspect: mocks.inspect }],
}));
vi.mock("./connected-accounts", () => ({ openUserConnections: mocks.connected }));
vi.mock("./dev-server", () => ({ findPreviewDevServer: mocks.dev, PREVIEW_PROXY_PORT: 4000, SHORT_CALL_MS: 10_000 }));
import { currentPreviewUrl, PreviewLookupRateLimitError } from "./current-preview-url";
import { resetRateLimits } from "@/lib/rate-limit";
import { SandboxNotFoundError } from "./provider/types";

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimits();
  mocks.list.mockResolvedValue([{ id: "live", provider: "e2b" }]);
  mocks.inspect.mockResolvedValue({ previewUrl: mocks.url });
  mocks.connected.mockResolvedValue([]);
});

it("uses the editor's proxy URL for the owner's existing running preview", async () => {
  mocks.dev.mockResolvedValue({ port: 5173 });
  mocks.url.mockResolvedValue("https://4000-live.e2b.app");
  expect(await currentPreviewUrl("project", "owner")).toBe("https://4000-live.e2b.app");
  expect(mocks.list).toHaveBeenCalledWith(
    [expect.objectContaining({ id: "e2b" }), expect.objectContaining({ id: "test-fallback" })],
    { metadata: { userId: "owner", projectId: "project" }, limit: 2, requestTimeoutMs: 10_000 },
    { primary: "e2b", fallbacks: [], cooldown: "cooldown", skip: "failing" },
  );
  expect(mocks.url).toHaveBeenCalledWith(4000);
});

it("shows the empty state when there is no dev server", async () => {
  mocks.dev.mockResolvedValue(null);
  expect(await currentPreviewUrl("project", "owner")).toBeNull();
  expect(mocks.url).not.toHaveBeenCalled();
});

it("shows the empty state after the preview expires", async () => {
  mocks.list.mockResolvedValue([]);
  expect(await currentPreviewUrl("project", "owner")).toBeNull();
  expect(mocks.inspect).not.toHaveBeenCalled();
});

it("does not resume a sandbox that was paused or expired after listing", async () => {
  mocks.inspect.mockRejectedValue(new SandboxNotFoundError("Not running"));
  expect(await currentPreviewUrl("project", "owner")).toBeNull();
  expect(mocks.dev).not.toHaveBeenCalled();
});

it("bounds provider lookups per verified user across projects and both page/API callers", async () => {
  mocks.list.mockResolvedValue([]);
  await Promise.all(Array.from({ length: 30 }, (_, index) => currentPreviewUrl(`project-${index}`, "owner")));
  await expect(currentPreviewUrl("any-project", "owner")).rejects.toBeInstanceOf(PreviewLookupRateLimitError);
  expect(mocks.list).toHaveBeenCalledTimes(30);
  await currentPreviewUrl("project", "other-owner");
  expect(mocks.list).toHaveBeenCalledTimes(31);
});

it("opens a preview only on the account that listed it", async () => {
  const theirs = vi.fn().mockResolvedValue({ previewUrl: async () => "https://4000-theirs.e2b.app" });
  mocks.connected.mockResolvedValue([{ id: "e2b", account: "conn1", inspect: theirs }]);
  mocks.dev.mockResolvedValue({ port: 5173 });
  mocks.list.mockResolvedValue([{ id: "live", provider: "e2b", account: "conn1" }]);
  expect(await currentPreviewUrl("project", "owner")).toBe("https://4000-theirs.e2b.app");
  expect(mocks.connected).toHaveBeenCalledWith("owner");
  expect(theirs).toHaveBeenCalledWith("live", { requestTimeoutMs: 10_000 });

  mocks.list.mockResolvedValue([{ id: "live", provider: "e2b", account: "conn2" }]);
  expect(await currentPreviewUrl("project", "owner")).toBeNull();
  expect(mocks.inspect).not.toHaveBeenCalled();
});

it("treats a connected account's failing inspect as no preview", async () => {
  mocks.connected.mockResolvedValue([{ id: "e2b", account: "conn1", inspect: vi.fn().mockRejectedValue(new Error("401")) }]);
  mocks.list.mockResolvedValue([{ id: "live", provider: "e2b", account: "conn1" }]);
  expect(await currentPreviewUrl("project", "owner")).toBeNull();
});

it("treats a fallback provider's failing inspect as no preview; the primary's still throws", async () => {
  const error = new Error("provider down");
  mocks.inspect.mockRejectedValue(error);
  mocks.list.mockResolvedValue([{ id: "elsewhere", provider: "test-fallback" }]);
  expect(await currentPreviewUrl("project", "owner")).toBeNull();
  mocks.list.mockResolvedValue([{ id: "live", provider: "e2b" }]);
  await expect(currentPreviewUrl("project", "owner")).rejects.toBe(error);
});
