// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { LOST_RUN_MESSAGE } from "../src/features/conversations/agent-steps";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createCheckpoint, MAX_CHECKPOINTS_PER_PROJECT } from "./checkpoints";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const internalKey = "test-internal-key";
const MINUTE = 60_000;

async function setup() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  const alice = t.withIdentity({ subject: "user_alice" });
  const { projectId, conversationId } = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { name: "App", ownerId: "user_alice", updatedAt: 0 });
    return { projectId, conversationId: await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 0 }) };
  });

  /** One request and its run: `work` does the writes, `steps` is what the run recorded of them. */
  const run = async (prompt: string, steps: { tool: string; targets: string[]; error?: string }[], work?: (messageId: Id<"messages">) => Promise<unknown>) => {
    vi.advanceTimersByTime(MINUTE);
    const messageId = await t.run(async (ctx) => {
      await ctx.db.insert("messages", { conversationId, projectId, role: "user", content: prompt, status: "completed" });
      return ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: "", status: "processing" });
    });
    vi.advanceTimersByTime(MINUTE);
    const startedAt = Date.now();
    await work?.(messageId);
    await t.run((ctx) => ctx.db.patch("messages", messageId, {
      status: "completed", content: "Done.", completedAt: Date.now() + 1000,
      steps: steps.map((step, i) => ({ id: `${messageId}-${i}`, kind: "tool" as const, status: "done" as const, startedAt, endedAt: Date.now(), ...step })),
    }));
    vi.advanceTimersByTime(MINUTE);
  };
  const create = (name: string) => (messageId: Id<"messages">) =>
    t.mutation(api.system.createFile, { internalKey, messageId, projectId, name, content: "v1" });
  const write = (fileId: Id<"files">) => (messageId: Id<"messages">) =>
    t.mutation(api.system.updateFile, { internalKey, messageId, projectId, fileId, content: "v2" });
  const fileId = (name: string) =>
    t.run(async (ctx) => (await ctx.db.query("files").collect()).find((file) => file.name === name)!._id);
  const origin = async (name: string) => {
    const found = await alice.query(api.provenance.ofFile, { fileId: await fileId(name) });
    return found && { ...found, created: found.created?.text ?? null, lastChanged: found.lastChanged?.text ?? null };
  };
  const made = async () => {
    await run("Add a pricing page", [{ tool: "writeFiles", targets: ["Pricing.tsx"] }], create("Pricing.tsx"));
    return fileId("Pricing.tsx");
  };
  return { t, alice, projectId, conversationId, run, create, write, fileId, origin, made };
}

describe("where a file came from (#353)", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  test("names the message that created it and the last one that changed it", async () => {
    const { run, write, made, origin } = await setup();
    const id = await made();
    expect(await origin("Pricing.tsx")).toEqual({
      created: "Add a pricing page", lastChanged: "Add a pricing page", changedSince: false, editsKnown: true, complete: true,
    });
    await run("Make the button green", [{ tool: "editFile", targets: ["Pricing.tsx"] }], write(id));
    // One that only read it, and one whose write of it failed.
    await run("What does it cost?", [{ tool: "readFiles", targets: ["Pricing.tsx"] }]);
    await run("Two files", [{ tool: "writeFiles", targets: ["Pricing.tsx", "b.ts"], error: "Failed: Pricing.tsx is locked" }]);
    expect(await origin("Pricing.tsx")).toMatchObject({ created: "Add a pricing page", lastChanged: "Make the button green", changedSince: false });
  });

  test("follows a rename by the agent", async () => {
    const { t, projectId, run, write, made, origin } = await setup();
    const id = await made();
    await run("Make the button green", [{ tool: "editFile", targets: ["Pricing.tsx"] }], write(id));
    await run("Call it Plans", [{ tool: "renameFile", targets: ["Pricing.tsx", "Plans.tsx"] }], (messageId) =>
      t.mutation(api.system.renameFile, { internalKey, messageId, projectId, fileId: id, newName: "Plans.tsx" }));
    expect(await origin("Plans.tsx")).toMatchObject({ created: "Add a pricing page", lastChanged: "Make the button green", changedSince: false });
  });

  test("follows a renamed folder", async () => {
    const { t, alice, projectId, run, origin } = await setup();
    const parentId = await t.run((ctx) => ctx.db.insert("files", { projectId, name: "ui", type: "folder", updatedAt: Date.now() }));
    await run("Add a button", [{ tool: "writeFiles", targets: ["ui/button.tsx"] }], (messageId) =>
      t.mutation(api.system.createFile, { internalKey, messageId, projectId, parentId, name: "button.tsx", content: "" }));
    await run("Tidy up", [{ tool: "renameFile", targets: ["ui", "parts"] }], () => alice.mutation(api.files.renameFile, { id: parentId, newName: "parts" }));
    expect(await origin("button.tsx")).toMatchObject({ created: "Add a button", lastChanged: "Add a button", changedSince: false });
  });

  test("says so when it was edited or renamed by hand after the last message", async () => {
    const { alice, made, origin } = await setup();
    const id = await made();
    await alice.mutation(api.files.updateFile, { id, content: "mine" });
    expect(await origin("Pricing.tsx")).toMatchObject({ lastChanged: "Add a pricing page", changedSince: true });

    const other = await setup();
    const renamed = await other.made();
    await other.alice.mutation(api.files.renameFile, { id: renamed, newName: "Plans.tsx" });
    // The steps know no such name, but the file is still the one the message made.
    expect(await other.origin("Plans.tsx")).toMatchObject({ created: "Add a pricing page", lastChanged: null, changedSince: true });
  });

  test("does not take the history of an older file with the same name", async () => {
    const { alice, projectId, made, origin } = await setup();
    const id = await made();
    await alice.mutation(api.files.deleteFile, { id });
    vi.advanceTimersByTime(MINUTE);
    await alice.mutation(api.files.createFile, { projectId, name: "Pricing.tsx", content: "mine" });
    expect(await origin("Pricing.tsx")).toMatchObject({ created: null, lastChanged: null, changedSince: false, complete: true });
  });

  test("says so when a restored checkpoint took the change back or brought the file back", async () => {
    const { t, alice, projectId, run, write, made, origin } = await setup();
    const id = await made();
    const checkpointId = await t.run((ctx) => createCheckpoint(ctx, { projectId, label: "Good" }));
    await run("Make the button green", [{ tool: "editFile", targets: ["Pricing.tsx"] }], write(id));
    await alice.mutation(api.checkpoints.restore, { checkpointId });
    // The message whose change was taken back is not named alone.
    expect(await origin("Pricing.tsx")).toMatchObject({ created: "Add a pricing page", lastChanged: "Make the button green", changedSince: true });

    await alice.mutation(api.files.deleteFile, { id });
    vi.advanceTimersByTime(MINUTE);
    await alice.mutation(api.checkpoints.restore, { checkpointId });
    expect(await origin("Pricing.tsx")).toMatchObject({ created: null, lastChanged: null });
  });

  test("finds a swarm worker's file", async () => {
    const { t, projectId, run, create, origin } = await setup();
    await run("Build the shop", [{ tool: "delegateTasks", targets: ["Page", "Form"] }], async (messageId) => {
      await create("Form.tsx")(messageId);
      await t.run((ctx) => ctx.db.insert("agentTasks", {
        messageId, projectId, taskId: "form", role: "worker", title: "Form", brief: "", ownedPaths: [], modelId: "m", model: "m", status: "done", updatedAt: Date.now(),
        steps: [{ id: "w1", kind: "tool", tool: "writeFiles", targets: ["Form.tsx"], status: "done", startedAt: Date.now(), endedAt: Date.now() }],
      }));
    });
    expect(await origin("Form.tsx")).toMatchObject({ created: "Build the shop", lastChanged: "Build the shop" });
  });

  test("stops at its limit and says that it did", async () => {
    const { t, projectId, conversationId, made, origin } = await setup();
    await made();
    const content = "x".repeat(900 * 1024);
    for (let i = 0; i < 12; i++) {
      await t.run((ctx) => ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content, status: "completed", completedAt: Date.now() }));
    }
    expect(await origin("Pricing.tsx")).toMatchObject({ created: "Add a pricing page", lastChanged: null, complete: false });
  });

  test("tells when an edit by hand can't be known", async () => {
    const { t, made, origin } = await setup();
    await made();
    await t.run(async (ctx) => {
      const [row] = await ctx.db.query("fileContents").collect();
      await ctx.db.patch("fileContents", row._id, { updatedAt: undefined });
    });
    expect(await origin("Pricing.tsx")).toMatchObject({ lastChanged: "Add a pricing page", changedSince: false, editsKnown: false });
  });

  test("refuses another user's project and a visitor, and has nothing for a deleted file", async () => {
    const { t, alice, made } = await setup();
    const fileId = await made();
    await expect(t.withIdentity({ subject: "user_bob" }).query(api.provenance.ofFile, { fileId })).rejects.toThrow();
    await expect(t.query(api.provenance.ofFile, { fileId })).rejects.toThrow();
    await alice.mutation(api.files.deleteFile, { id: fileId });
    expect(await alice.query(api.provenance.ofFile, { fileId })).toBeNull();
  });
});

describe("edits by hand a restore would lose (#363)", () => {
  beforeEach(() => {
    vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  /** A project with a file of the agent's, and a checkpoint from after it. */
  async function saved() {
    const context = await setup();
    const { t, alice, projectId, made } = context;
    const id = await made();
    const snapshot = async (label: string) => {
      const checkpointId = await t.run((ctx) => createCheckpoint(ctx, { projectId, label }));
      vi.advanceTimersByTime(MINUTE);
      return checkpointId;
    };
    const checkpointId = await snapshot("Before restore");
    const edit = async (fileId = id) => {
      await alice.mutation(api.files.updateFile, { id: fileId, content: "mine" });
      vi.advanceTimersByTime(MINUTE);
    };
    const edits = () => alice.query(api.provenance.manualEdits, { checkpointId });
    return { ...context, id, checkpointId, snapshot, edit, edits };
  }

  test("names the files the user changed or made, also with a run on others in between", async () => {
    const { alice, projectId, run, create, edit, edits } = await saved();
    expect(await edits()).toEqual([]);
    await edit();
    await alice.mutation(api.files.createFile, { projectId, name: "mine.ts", content: "" });
    await run("Add a form", [{ tool: "writeFiles", targets: ["Form.tsx"] }], create("Form.tsx"));
    expect(await edits()).toEqual(["Pricing.tsx", "mine.ts"]);
  });

  test("leaves out what the agent wrote after the user, and an edit during a run", async () => {
    const { id, run, write, edit, edits } = await saved();
    await edit();
    await run("Make the button green", [{ tool: "editFile", targets: ["Pricing.tsx"] }], write(id));
    expect(await edits()).toEqual([]);
    await run("What does it cost?", [], () => edit());
    expect(await edits()).toEqual([]);
  });

  test("leaves out an edit from before the checkpoint, and one without a time", async () => {
    const { t, alice, edit, edits, snapshot } = await saved();
    await edit();
    const checkpointId = await snapshot("Before restore");
    expect(await alice.query(api.provenance.manualEdits, { checkpointId })).toEqual([]);
    expect(await edits()).toEqual(["Pricing.tsx"]);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("fileContents").collect()) await ctx.db.patch("fileContents", row._id, { updatedAt: undefined });
    });
    expect(await edits()).toEqual([]);
  });

  test("leaves out what a restore wrote", async () => {
    const { alice, id, checkpointId, run, write, edits } = await saved();
    await run("Make the button green", [{ tool: "editFile", targets: ["Pricing.tsx"] }], write(id));
    await alice.mutation(api.checkpoints.restore, { checkpointId });
    expect(await edits()).toEqual([]);
  });

  test("says nothing after a pull until the project was synced again", async () => {
    const { t, projectId, snapshot, edit, edits } = await saved();
    await snapshot("Before pull from GitHub @ abc1234");
    await edit();
    expect(await edits()).toEqual([]);
    await t.run((ctx) => ctx.db.patch("projects", projectId, {
      githubSync: { repo: "octocat/site", branch: "main", lastSyncedSha: "abc1234", lastSyncedAt: Date.now() },
    }));
    vi.advanceTimersByTime(MINUTE);
    await edit();
    expect(await edits()).toEqual(["Pricing.tsx"]);
  });

  test("says nothing after the run of a deleted chat, or a lost run", async () => {
    const deleted = await saved();
    await deleted.snapshot("Before a run in a deleted chat");
    await deleted.edit();
    expect(await deleted.edits()).toEqual([]);

    const lost = await saved();
    await lost.t.run((ctx) => ctx.db.insert("messages", {
      conversationId: lost.conversationId, projectId: lost.projectId, role: "assistant", content: LOST_RUN_MESSAGE, status: "completed", completedAt: Date.now(),
    }));
    vi.advanceTimersByTime(MINUTE);
    await lost.edit();
    expect(await lost.edits()).toEqual([]);
  });

  test("says nothing about a time whose checkpoints are gone", async () => {
    const { t, projectId, checkpointId, snapshot, edit, edits } = await saved();
    await edit();
    for (let i = 0; i < MAX_CHECKPOINTS_PER_PROJECT - 1; i++) await snapshot("Before restore");
    expect(await edits()).toEqual(["Pricing.tsx"]);
    // A shared version outlives the others.
    await t.run((ctx) => ctx.db.patch("projects", projectId, { shareCheckpointId: checkpointId }));
    await snapshot("Before restore");
    expect(await edits()).toEqual([]);
  });

  test("refuses another user and a visitor", async () => {
    const { t, checkpointId } = await saved();
    await expect(t.withIdentity({ subject: "user_bob" }).query(api.provenance.manualEdits, { checkpointId })).rejects.toThrow();
    await expect(t.query(api.provenance.manualEdits, { checkpointId })).rejects.toThrow();
  });
});
