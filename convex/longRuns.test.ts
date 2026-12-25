// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { LOST_RUN_MESSAGE, LOST_RUN_MS } from "../src/features/conversations/agent-steps";
import { api, internal } from "./_generated/api";
import schema from "./schema";

/**
 * What a run without recorded progress and a run handed to a second worker get
 * today. These describe current behaviour, not the goal: the fix for each
 * changes its test.
 */

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const START = 1_000;

const setup = async () => {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "user_alice", updatedAt: 1 });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    const messageId = await ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "", status: "processing" });
    return { projectId, conversationId, messageId };
  });
  return { t, ...ids };
};

beforeEach(() => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test("a live run whose model stays silent for 20 minutes is ended, and its later work is refused", async () => {
  const { t, projectId, messageId } = await setup();
  await t.mutation(api.system.upsertMessageSteps, {
    internalKey, messageId, steps: [{ id: "a", kind: "tool", tool: "writeFiles", status: "done", startedAt: START, endedAt: START }],
  });

  vi.setSystemTime(START + LOST_RUN_MS + 60_000);
  await t.mutation(internal.maintenance.failLostMessageRuns, {});

  expect(await t.run((ctx) => ctx.db.get("messages", messageId))).toMatchObject({ status: "completed", content: LOST_RUN_MESSAGE });
  expect(await t.mutation(api.credits.startModelCall, { internalKey, messageId })).toEqual({ running: false });
  await expect(
    t.mutation(api.system.createFile, { internalKey, messageId, projectId, name: "late.ts", content: "" }),
  ).rejects.toThrow("This run has stopped writing");
});

test("a second Inngest run may not take over a reply from the first", async () => {
  const { t, ...ids } = await setup();
  await t.run((ctx) => ctx.db.patch("messages", ids.messageId, { creditAdmission: { runId: "run-1", limit: 5, swarm: false } }));
  const claim = (runId: string) => t.mutation(api.credits.claimExecution, { internalKey, ...ids, runId });

  expect(await claim("run-1")).toMatchObject({ allowed: true, limit: 5 });
  expect(await claim("run-2")).toMatchObject({ allowed: false });
});
