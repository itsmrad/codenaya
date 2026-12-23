import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { resetRateLimits } from "@/lib/rate-limit";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), action: vi.fn(), state: vi.fn(), prepare: vi.fn(), heartbeat: vi.fn(), after: vi.fn(), boot: vi.fn(), query: vi.fn(), env: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: mocks.auth }));
vi.mock("convex/nextjs", () => ({ fetchAction: mocks.action, fetchQuery: mocks.query }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/features/share/server/public-preview", () => ({ previewState: mocks.state, preparePreview: mocks.prepare, heartbeatPreview: mocks.heartbeat, bootPreview: mocks.boot }));
vi.mock("@/features/security/server/scan-stored-project", () => ({ storedScanEnv: mocks.env }));
import { POST } from "./route";
const request = (extra = {}) => new Request("http://localhost:3100/api/share-link", { method: "POST", body: JSON.stringify({ projectId: "project", mode: "snapshot", minutes: 0, ...extra }) });
beforeEach(() => {
  vi.resetAllMocks(); resetRateLimits();
  mocks.auth.mockResolvedValue({ userId: "owner", getToken: async () => "jwt" });
  mocks.action.mockResolvedValue("same-slug");
  mocks.state.mockResolvedValue({ status: "boot" });
  mocks.query.mockResolvedValue(null);
  mocks.env.mockResolvedValue([]);
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "route-test-key");
});
afterEach(() => vi.unstubAllEnvs());
test("rejects anonymous and malformed requests before saving or booting", async () => {
  expect((await POST(request({ minutes: 7 }))).status).toBe(400);
  mocks.auth.mockResolvedValue({ userId: null });
  expect((await POST(request())).status).toBe(401);
  expect(mocks.action).not.toHaveBeenCalled();
  expect(mocks.prepare).not.toHaveBeenCalled();
});
test("on-demand Generate saves once with owner auth without starting a sandbox", async () => {
  expect(await (await POST(request())).json()).toEqual({ status: "saved" });
  expect(mocks.action).toHaveBeenCalledTimes(1);
  expect(mocks.action).toHaveBeenCalledWith(expect.anything(), { projectId: "project", options: { mode: "snapshot", minutes: 0, updateSnapshot: false } }, { token: "jwt" });
  expect(mocks.prepare).not.toHaveBeenCalled();
});
test("keep-live Generate schedules one boot without deriving policy from the request origin", async () => {
  const prepared = { state: { status: "boot" } };
  mocks.prepare.mockResolvedValue(prepared);
  expect(await (await POST(request({ minutes: 15 }))).json()).toEqual({ status: "boot" });
  expect(mocks.after).toHaveBeenCalledTimes(1);
  await mocks.after.mock.calls[0][0]();
  expect(mocks.boot).toHaveBeenCalledWith("same-slug", prepared);
});
test("Update attaches to the existing unchanged build without booting", async () => {
  const state = { status: "ready", sandboxId: "e2b:one" };
  mocks.state.mockResolvedValue(state);
  mocks.prepare.mockResolvedValue({ state });
  mocks.heartbeat.mockResolvedValue(state);
  expect(await (await POST(request({ minutes: 30 }))).json()).toEqual({ status: "ready" });
  expect(mocks.prepare).toHaveBeenCalledWith("same-slug", undefined, true);
  expect(mocks.after).not.toHaveBeenCalled();
});
test("only an actual owner-cap result returns busy", async () => {
  mocks.prepare.mockResolvedValue({ state: { status: "busy" } });
  expect(await (await POST(request({ minutes: 15 }))).json()).toEqual({ status: "busy" });
});

test("enable-only authenticates without applying drafts or preparing another build", async () => {
  const response = await POST(new Request("http://localhost:3100/api/share-link", { method: "POST",
    body: JSON.stringify({ projectId: "project", enableOnly: true, mode: "latest", minutes: 30, updateSnapshot: true }),
  }));
  expect(await response.json()).toEqual({ status: "saved" });
  expect(mocks.action).toHaveBeenCalledWith(expect.anything(), { projectId: "project" }, { token: "jwt" });
  expect(mocks.state).not.toHaveBeenCalled();
  expect(mocks.prepare).not.toHaveBeenCalled();
});

const finding = { file: "src/pay.ts", line: 2, rule: "stripe", severity: "high", id: "a".repeat(32) };
test("a refusal from the project check answers 409 with the findings", async () => {
  mocks.action.mockRejectedValue(new ConvexError({ code: "CONFLICT", message: "Found", reason: "secrets_found", findings: JSON.stringify([finding]) }));
  const response = await POST(request());
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: expect.any(String), code: "secrets_found", findings: [finding] });
  mocks.action.mockRejectedValue(new ConvexError({ code: "LIMIT_EXCEEDED", message: "Too large", reason: "scan_too_large", findings: "[]" }));
  expect(await (await POST(request())).json()).toMatchObject({ code: "scan_too_large", findings: [] });
  expect(mocks.prepare).not.toHaveBeenCalled();
});
test("a stored secret value in the shared files is refused before saving, without the value", async () => {
  const value = "correct-horse-battery";
  mocks.query.mockResolvedValue([{ path: "src/db.ts", content: `// setup\nconnect("${value}");` }]);
  mocks.env.mockResolvedValue([{ key: "DB_PASSWORD", value, visibility: "secret" }]);
  const response = await POST(request());
  const text = await response.text();
  expect(response.status).toBe(409);
  expect(JSON.parse(text)).toMatchObject({ code: "secrets_found", findings: [{ file: "src/db.ts", line: 2, rule: "stored-secret" }] });
  expect(text).not.toContain(value);
  expect(mocks.query).toHaveBeenCalledWith(expect.anything(), { projectId: "project", options: { mode: "snapshot", minutes: 0, updateSnapshot: false } }, { token: "jwt" });
  expect(mocks.action).not.toHaveBeenCalled();
});
test("Continue anyway passes on the reviewed ids, and a stored value that was not shown is refused", async () => {
  const value = "correct-horse-battery";
  mocks.env.mockResolvedValue([{ key: "DB_PASSWORD", value, visibility: "secret" }]);
  mocks.query.mockResolvedValue([{ path: "src/db.ts", content: `connect("${value}");` }]);
  // "Review" on a paused link is this same enable-only request.
  const review = (extra = {}) => POST(new Request("http://localhost:3100/api/share-link", { method: "POST", body: JSON.stringify({ projectId: "project", enableOnly: true, ...extra }) }));
  const { findings } = await (await review()).json();
  expect(findings).toMatchObject([{ file: "src/db.ts", rule: "stored-secret" }]);
  expect((await review({ acceptedFindings: { ids: ["b".repeat(32)], tooLarge: true } })).status).toBe(409);
  expect(mocks.action).not.toHaveBeenCalled();
  const acceptedFindings = { ids: [findings[0].id], tooLarge: false };
  expect(await (await review({ acceptedFindings })).json()).toEqual({ status: "saved" });
  expect(mocks.action).toHaveBeenCalledWith(expect.anything(), { projectId: "project", acceptedFindings }, { token: "jwt" });
});
test("a malformed acceptance is rejected", async () => {
  for (const acceptedFindings of [true, null, { ids: [1], tooLarge: false }, { ids: [] }]) {
    expect((await POST(request({ acceptedFindings }))).status).toBe(400);
  }
  expect(mocks.action).not.toHaveBeenCalled();
});

test("Review returns the current findings again when the files change", async () => {
  const review = (acceptedFindings?: unknown) => POST(request({ enableOnly: true, acceptedFindings }));
  mocks.env.mockResolvedValue([{ key: "DB_PASSWORD", value: "first-private-value", visibility: "secret" }]);
  mocks.query.mockResolvedValue([{ path: "src/db.ts", content: 'connect("first-private-value");' }]);
  const { findings: first } = await (await review()).json();
  mocks.env.mockResolvedValue([{ key: "DB_PASSWORD", value: "second-private-value", visibility: "secret" }]);
  mocks.query.mockResolvedValue([{ path: "src/db.ts", content: 'connect("second-private-value");' }]);
  const again = await review({ ids: first.map(({ id }: { id: string }) => id), tooLarge: true });
  expect(again.status).toBe(409);
  const { findings } = await again.json();
  expect(findings).toMatchObject([{ file: "src/db.ts", line: 1, id: expect.any(String) }]);
  expect(findings[0].id).not.toBe(first[0].id);
  expect(mocks.action).not.toHaveBeenCalled();
});
