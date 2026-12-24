import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  mutation: vi.fn(), startBotRun: vi.fn(), runHandoff: vi.fn(),
}));
vi.mock("@/features/auth/server/require-user-id", () => ({ requireUserId: async () => ({ userId: "alice" }) }));
vi.mock("@/lib/convex-client", () => ({ convex: { mutation: harness.mutation } }));
vi.mock("@/lib/rate-limit", () => ({ AGENT_MESSAGE_RATE_LIMIT: {}, checkRateLimit: () => ({ allowed: true }), rateLimitedResponse: vi.fn() }));
vi.mock("@/features/bots/server/start-bot-run", () => ({ startBotRun: harness.startBotRun }));
vi.mock("@/features/bots/server/hand-off", () => ({ runHandoff: harness.runHandoff }));

import { POST as start } from "./[pipelineId]/run/route";
import { POST as decide } from "./runs/[pipelineRunId]/decide/route";

const request = (body: object) => new Request("http://localhost", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const pressStart = () => start(request({ requestId: "click", ownerId: "bob" }), { params: Promise.resolve({ pipelineId: "p1" }) });
const pressApprove = (more = {}) => decide(request({ runId: "run1", note: "Go", ownerId: "bob", ...more }), { params: Promise.resolve({ pipelineRunId: "r1" }) });
const called = () => harness.mutation.mock.calls.map(([reference]) => getFunctionName(reference));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "key");
});

it("starts the first bot for the signed-in user, whatever the body says", async () => {
  harness.mutation.mockResolvedValue({ pipelineRunId: "r1", botId: "b1" });
  harness.startBotRun.mockResolvedValue({ started: true });
  const response = await pressStart();
  expect([response.status, await response.json()]).toEqual([200, { runId: "r1" }]);
  expect(harness.mutation.mock.calls[0][1]).toEqual({ internalKey: "key", ownerId: "alice", pipelineId: "p1", requestId: "click" });
  expect(harness.startBotRun).toHaveBeenCalledWith({
    internalKey: "key", ownerId: "alice", botId: "b1", pipelineRunId: "r1", dedupeKey: "pipeline:r1", trigger: "manual",
  });
});

it("forgets a run whose first bot was refused, and says why", async () => {
  harness.mutation.mockResolvedValue({ pipelineRunId: "r1", botId: "b1" });
  harness.startBotRun.mockResolvedValue({ started: false, code: "daily_runs", error: "Too many", status: 409 });
  const response = await pressStart();
  expect([response.status, await response.json()]).toEqual([409, { error: "Too many", code: "daily_runs" }]);
  expect(called()).toEqual(["botPipelines:begin", "botPipelines:discard"]);
});

it("starts no bot when the pipeline itself refuses", async () => {
  harness.mutation.mockResolvedValue({ refused: "This pipeline is switched off." });
  const response = await pressStart();
  // Without a code the browser would send the same request id again.
  expect([response.status, await response.json()]).toEqual([409, { error: "This pipeline is switched off.", code: "pipeline_refused" }]);
  expect(harness.startBotRun).not.toHaveBeenCalled();
});

it("hands the approved stage on", async () => {
  harness.mutation.mockResolvedValue({ messageId: "m1" });
  harness.runHandoff.mockResolvedValue({ started: true });
  expect((await pressApprove()).status).toBe(200);
  expect(harness.mutation.mock.calls[0][1]).toEqual({ internalKey: "key", ownerId: "alice", pipelineRunId: "r1", runId: "run1", note: "Go" });
  expect(harness.runHandoff).toHaveBeenCalledWith({ internalKey: "key", messageId: "m1" });
});

it("starts nothing when nothing waits, or the run is someone else's", async () => {
  harness.mutation.mockResolvedValue(null);
  expect((await pressApprove()).status).toBe(409);
  harness.mutation.mockRejectedValue(new ConvexError({ code: "NOT_FOUND", message: "Pipeline run not found" }));
  expect((await pressApprove()).status).toBe(404);
  expect(harness.runHandoff).not.toHaveBeenCalled();
});

it("sends a stage back, and says why it can't", async () => {
  harness.mutation.mockRejectedValue(new ConvexError({ code: "INVALID_ARGUMENT", message: "Say in the note what should change" }));
  const response = await pressApprove({ sendBack: true });
  expect(harness.mutation.mock.calls[0][1]).toMatchObject({ runId: "run1", note: "Go", sendBack: true });
  expect([response.status, await response.json()]).toEqual([400, { error: "Say in the note what should change" }]);
  expect(harness.runHandoff).not.toHaveBeenCalled();
});
