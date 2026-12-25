// @vitest-environment edge-runtime
/// <reference types="vite/client" />
/** The automatic fix, end to end but for GitHub, the agent and the diff with GitHub. */
import { convexTest } from "convex-test";
import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../../../convex/_generated/api";
import schema from "../../../../convex/schema";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  send: vi.fn(),
  sendMessage: vi.fn(),
  prompt: vi.fn(),
  checks: vi.fn(),
  differs: vi.fn(),
  pull: vi.fn(),
}));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/inngest/client", () => ({
  inngest: { send: mocks.send, createFunction: (config: unknown, handler: object) => Object.assign(handler, { config }) },
}));
vi.mock("octokit", () => ({
  RequestError: class extends Error {},
  Octokit: class { rest = { pulls: { get: mocks.pull } }; },
}));
vi.mock("@/features/conversations/server/send-message", () => ({ sendMessage: mocks.sendMessage }));
vi.mock("../server/github-token", () => ({ requireJobGithubToken: async () => "gho_test" }));
vi.mock("../server/github-checks", () => ({ failedChecksPrompt: mocks.prompt, readCommitChecks: mocks.checks }));
vi.mock("./pull-from-github", () => ({ differsFromCommit: mocks.differs }));
vi.mock("./push-to-github", () => ({ WATCH_CHECKS_EVENT: "github/checks.watch", currentFiles: async () => [] }));

import { resetRateLimits } from "@/lib/rate-limit";
import { fixFailedChecks } from "./fix-failed-checks";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const KEY = "test-internal-key";
const SHA = "a".repeat(40);
const runs = (conclusion: string | null) => ({
  runs: [{ name: "test", status: conclusion ? "completed" : "in_progress", conclusion, html_url: null }],
  statuses: [],
});

let t: ReturnType<typeof convexTest>;
let projectId: Awaited<ReturnType<typeof seed>>["projectId"];
let conversationId: Awaited<ReturnType<typeof seed>>["conversationId"];

const seed = () =>
  t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", {
      name: "App", ownerId: "owner", updatedAt: 1, fixFailedChecks: { tries: 2 },
      githubSync: {
        repo: "acme/app", branch: "main", lastSyncedSha: "s0", lastSyncedAt: 1,
        pullRequest: { number: 7, url: "https://github.com/acme/app/pull/7", branch: "codenaya-pr-x", headSha: SHA, headAt: Date.now() - 1000, baseMoved: false },
      },
    });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: 1 });
    return { projectId, conversationId };
  });

const reply = (status: "processing" | "completed", content = "Fixed it") =>
  t.run((ctx) => ctx.db.insert("messages", {
    projectId, conversationId, role: "assistant", content, status, runModel: { modelId: "m1", label: "M1" },
  }));

const sleep = vi.fn(async () => {});
const run = (tries = 0) => {
  const handler = fixFailedChecks as unknown as (input: object) => Promise<{ ended: string }>;
  return handler({
    event: { data: { projectId, userId: "owner", number: 7, headSha: SHA, tries } },
    step: { sleep, run: (_: string, work: () => unknown) => work() },
  });
};
const note = async () => (await t.run((ctx) => ctx.db.get("projects", projectId)))?.fixFailedChecks?.note;

beforeEach(async () => {
  vi.resetAllMocks();
  resetRateLimits();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", KEY);
  t = convexTest(schema, modules);
  mocks.query.mockImplementation((ref, args) => t.query(ref, args));
  mocks.mutation.mockImplementation((ref, args) => t.mutation(ref, args));
  ({ projectId, conversationId } = await seed());
  mocks.checks.mockResolvedValue(runs("failure"));
  mocks.prompt.mockResolvedValue("Fix it");
  mocks.pull.mockResolvedValue({ data: { state: "open", head: { sha: SHA, repo: { id: 1 } }, base: { repo: { id: 1 } } } });
  // Before the fix the project is what was sent; after it, it isn't.
  mocks.differs.mockResolvedValueOnce(false).mockResolvedValue(true);
  mocks.sendMessage.mockImplementation(async () => Response.json({ success: true, messageId: await reply("completed") }));
});
afterEach(() => vi.unstubAllEnvs());

describe("fixing failed checks by itself", () => {
  it("asks the agent through a normal chat message, then sends the fix to the same pull request", async () => {
    expect(await run()).toEqual({ ended: "sent" });
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
    expect(mocks.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner", conversationId, message: "Fix it", source: "fix" }));
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({
      id: `fix-${projectId}-${SHA}`,
      name: "github/sync.push",
      data: { projectId, userId: "owner", pullRequest: {}, fix: { number: 7, tries: 1 } },
    }));
    expect(await note()).toContain("try 1 of 2");
  });

  it("uses the model of the owner's last run", async () => {
    await t.run((ctx) => ctx.db.insert("messages", {
      projectId, conversationId, role: "assistant", content: "Old", status: "completed", mode: "plan",
      runModel: { modelId: "picked", label: "Picked" },
    }));
    await run();
    expect(mocks.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ model: { modelId: "picked" } }));
  });

  it("waits for the checks without starting anything", async () => {
    mocks.checks.mockResolvedValue(runs(null));
    expect(await run()).toEqual({ ended: "the checks took too long" });
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });

  it("ends when the checks pass, or when there are none", async () => {
    mocks.checks.mockResolvedValue(runs("success"));
    expect(await run()).toEqual({ ended: "passed" });
    mocks.checks.mockResolvedValue({ runs: [], statuses: [] });
    expect(await run()).toEqual({ ended: "nothing to follow" });
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });

  it("stops after the tries the owner allowed", async () => {
    expect(await run(2)).toEqual({ ended: "no fix started" });
    expect(mocks.sendMessage).not.toHaveBeenCalled();
    expect(await note()).toContain("still fail after 2 tries");
  });

  it("does nothing once it is switched off, or another commit was sent", async () => {
    await t.withIdentity({ subject: "owner" }).mutation(api.githubSync.setFixFailedChecks, { projectId, tries: 0 });
    expect(await run()).toEqual({ ended: "nothing to follow" });
    expect(mocks.checks).not.toHaveBeenCalled();
  });

  it("does nothing in an archived project", async () => {
    await t.withIdentity({ subject: "owner" }).mutation(api.projects.archive, { id: projectId });
    expect(await run()).toEqual({ ended: "nothing to follow" });
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    ["a fork's pull request", () => mocks.pull.mockResolvedValue({ data: { state: "open", head: { sha: SHA, repo: { id: 2 } }, base: { repo: { id: 1 } } } })],
    ["a fork that is gone", () => mocks.pull.mockResolvedValue({ data: { state: "open", head: { sha: SHA, repo: null }, base: { repo: { id: 1 } } } })],
    ["commits made on GitHub", () => mocks.pull.mockResolvedValue({ data: { state: "open", head: { sha: "b", repo: { id: 1 } }, base: { repo: { id: 1 } } } })],
    ["edits the user has not sent", () => mocks.differs.mockReset().mockResolvedValue(true)],
    ["a run that is going", () => reply("processing")],
    ["a run that was not sent", () => reply("completed")],
    ["nothing the agent could fix", () => mocks.prompt.mockResolvedValue(null)],
  ])("starts nothing for %s, and says so", async (_, change) => {
    await change();
    expect(await run()).toEqual({ ended: "no fix started" });
    expect(mocks.sendMessage).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(await note()).toBeTruthy();
  });

  it("says why when the message was refused, such as for too few credits", async () => {
    mocks.sendMessage.mockResolvedValue(Response.json({ error: "You are out of credits." }, { status: 402 }));
    expect(await run()).toEqual({ ended: "no fix started" });
    expect(await note()).toContain("You are out of credits.");
  });

  it("sends nothing when the agent changed nothing", async () => {
    mocks.differs.mockReset().mockResolvedValue(false);
    expect(await run()).toEqual({ ended: "not sent" });
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("sends nothing when other work appeared meanwhile", async () => {
    mocks.sendMessage.mockImplementation(async () => {
      const messageId = await reply("completed");
      await reply("completed", "Another run");
      return Response.json({ messageId });
    });
    expect(await run()).toEqual({ ended: "not sent" });
    expect(await note()).toContain("other new work");
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("asks only Convex functions that need the internal key", async () => {
    await run();
    expect(new Set(mocks.query.mock.calls.map(([ref]) => getFunctionName(ref)))).toEqual(
      new Set(["system:getProjectById", "githubSync:fixContext", "system:getMessageById"]),
    );
  });
});
