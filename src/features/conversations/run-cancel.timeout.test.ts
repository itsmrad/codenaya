import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { maxDuration } from "@/app/api/messages/cancel/route";
import type { Id } from "../../../convex/_generated/dataModel";
import { CANCEL_TIMEOUT_MS, cancelRun, stopAndUndoRun } from "./run-cancel";

vi.mock("@/features/auth/server/require-user-id", () => ({ requireUserId: vi.fn() }));
vi.mock("@/features/projects/server/require-owned-project", () => ({ requireOwnedProject: vi.fn() }));
vi.mock("@/lib/convex-client", () => ({ convex: {} }));
vi.mock("@/lib/message-processor", () => ({ markMessageCancelled: vi.fn(), dispatchCancelMessage: vi.fn() }));

// The real ky, so its own timeout and retries are under test.
const RUN = "run" as Id<"messages">;
const fetchMock = vi.fn<(request: Request) => Promise<Response>>();
const reply = (status: number, body: object = {}) => Response.json(body, { status });
let sent: Promise<unknown> | undefined;
const replyAfter = (ms: number, response: Response) =>
  fetchMock.mockImplementation((request) => {
    sent = request.clone().json();
    return new Promise((resolve) => setTimeout(() => resolve(response), ms));
  });

/** Runs `call` to its end on the fake clock: its value, or the error the chat would show. */
const settle = async <T>(call: () => Promise<T>) => {
  const result = call().then((value) => ({ value }), (error: unknown) => ({ error }));
  await vi.advanceTimersByTimeAsync(CANCEL_TIMEOUT_MS + 60_000);
  return await result;
};

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  // The browser resolves the relative URL; Node's Request needs an origin.
  const NodeRequest = Request;
  vi.stubGlobal("Request", class extends NodeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      super(typeof input === "string" ? new URL(input, "http://localhost") : input, init);
    }
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a slow cancel request", () => {
  it("waits a little longer than the route may run", () => {
    expect(CANCEL_TIMEOUT_MS).toBeGreaterThan(maxDuration * 1000);
    expect(CANCEL_TIMEOUT_MS).toBeLessThanOrEqual(maxDuration * 1000 + 10_000);
  });

  it("accepts a Stop answered after more than 10 s, with one request", async () => {
    replyAfter(12_000, reply(200, { cancelled: true }));
    expect(await settle(() => cancelRun("p1", "button"))).toEqual({ value: true });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("accepts a stop and undo answered after more than 10 s, with one request", async () => {
    replyAfter(12_000, reply(200, { undoCheckpointId: "c1" }));
    expect(await settle(() => stopAndUndoRun("p1", RUN))).toEqual({ value: { undoCheckpointId: "c1" } });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(await sent).toEqual({
      projectId: "p1", messageId: "run", source: "button", undo: true,
    });
  });

  it.each([
    { name: "never comes", answer: () => fetchMock.mockReturnValue(new Promise(() => {})) },
    { name: "is the host's 504", answer: () => replyAfter(60_000, reply(504)) },
  ])("reports no failure when the answer $name", async ({ answer }) => {
    answer();
    expect(await settle(() => cancelRun("p1", "esc"))).toEqual({ value: false });
    expect(await settle(() => stopAndUndoRun("p1", RUN))).toEqual({ value: null });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("still reports a real failure, without retrying", async () => {
    replyAfter(10, reply(500));
    expect(await settle(() => cancelRun("p1", "button"))).toHaveProperty("error");
    expect(await settle(() => stopAndUndoRun("p1", RUN))).toHaveProperty("error");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
