import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: vi.fn(), owned: vi.fn(), query: vi.fn(), mutation: vi.fn(), mark: vi.fn(), dispatch: vi.fn(), startQueued: vi.fn() }));
vi.mock("@/features/auth/server/require-user-id", () => ({ requireUserId: mocks.user }));
vi.mock("@/features/projects/server/require-owned-project", () => ({ requireOwnedProject: mocks.owned }));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/lib/message-processor", () => ({ markMessageCancelled: mocks.mark, dispatchCancelMessage: mocks.dispatch }));
vi.mock("@/features/conversations/server/start-queued", () => ({ startQueued: mocks.startQueued }));

import { POST } from "./route";

const request = (body: object) => new Request("http://localhost/api/messages/cancel", {
  method: "POST", body: JSON.stringify(body),
});

describe("POST /api/messages/cancel", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "internal");
    mocks.user.mockResolvedValue({ userId: "owner" });
    mocks.owned.mockResolvedValue({ found: { _id: "project" } });
    mocks.query.mockResolvedValue([{ _id: "run" }]);
    mocks.mutation.mockResolvedValue("undo-checkpoint");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("restores the authenticated owner's run between its status and its cancel event", async () => {
    const order: string[] = [];
    mocks.mark.mockImplementation(async () => { order.push("status"); });
    mocks.dispatch.mockImplementation(async () => { order.push("cancel event"); });
    mocks.startQueued.mockImplementation(async () => { order.push("what waits"); });
    mocks.mutation.mockImplementation(async () => { order.push("restore"); return "undo-checkpoint"; });
    const response = await POST(request({ projectId: "project", messageId: "run", undo: true }));
    expect(order).toEqual(["status", "restore", "cancel event", "what waits"]);
    expect(mocks.mutation.mock.calls[0][1]).toEqual({ internalKey: "internal", ownerId: "owner", messageId: "run" });
    expect(await response.json()).toMatchObject({ cancelled: true, undoCheckpointId: "undo-checkpoint" });
  });

  it("does not cancel a newer run when the undo target is stale", async () => {
    const response = await POST(request({ projectId: "project", messageId: "old-run", undo: true }));
    expect(response.status).toBe(409);
    expect(mocks.mark).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("keeps plain Stop without restoring", async () => {
    await POST(request({ projectId: "project" }));
    expect(mocks.mark).toHaveBeenCalledWith({ internalKey: "internal", messageId: "run" });
    expect(mocks.dispatch).toHaveBeenCalledWith({ messageId: "run" });
    expect(mocks.mutation).not.toHaveBeenCalled();
  });

  it("stops only what would start next when no run is going", async () => {
    mocks.query.mockResolvedValue([]);
    const response = await POST(request({ projectId: "project", undo: true, messageId: "run" }));
    expect(await response.json()).toMatchObject({ cancelled: false });
    expect(mocks.mark).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(mocks.mutation.mock.calls.map(([ref, args]) => [getFunctionName(ref), args]))
      .toEqual([["messageQueue:pause", { internalKey: "internal", projectId: "project" }]]);
  });
});
