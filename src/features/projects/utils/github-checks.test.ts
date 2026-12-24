import { describe, expect, it } from "vitest";

import { lastPushedCommit, MAX_FAILED_CHECKS_LISTED, summarizeChecks } from "./github-checks";

const PAGE = "https://github.com/acme/app/commit/abc/checks";
const run = (name: string, conclusion: string | null, status = "completed") => ({
  name, status, conclusion, html_url: `https://github.com/acme/app/runs/${name}`,
});
const status = (context: string, state: string, target_url: string | null = null) => ({ context, state, target_url });

describe("summarizeChecks", () => {
  it("says none without checks, and passed when nothing failed", () => {
    expect(summarizeChecks([], [], PAGE)).toMatchObject({ state: "none", total: 0 });
    expect(
      summarizeChecks([run("a", "success"), run("b", "skipped"), run("c", "neutral")], [status("d", "success")], PAGE)
    ).toEqual({ state: "passed", total: 4, failedCount: 0, failed: [] });
  });

  it("is running while either kind is unfinished, and still names what failed", () => {
    expect(summarizeChecks([run("a", null, "queued")], [], PAGE).state).toBe("running");
    expect(summarizeChecks([run("a", "failure")], [status("d", "pending")], PAGE)).toMatchObject({
      state: "running",
      failed: [{ name: "a" }],
    });
  });

  it("names every failure of both kinds with a link and why it stopped", () => {
    const result = summarizeChecks(
      [run("test", "failure"), run("build", "timed_out"), run("lint", "success")],
      [status("deploy", "error", "https://ci.example.com/1")],
      PAGE
    );
    expect(result).toMatchObject({ state: "failed", total: 4, failedCount: 3 });
    expect(result.failed).toEqual([
      { name: "test", url: "https://github.com/acme/app/runs/test", reason: undefined },
      { name: "build", url: "https://github.com/acme/app/runs/build", reason: "timed out" },
      { name: "deploy", url: "https://ci.example.com/1", reason: undefined },
    ]);
  });

  it("never passes on a link that is not https, or a name that hides or floods", () => {
    const { failed } = summarizeChecks([], [
      status("a\u202Eb\n", "failure", "javascript:alert(1)"),
      status("\u200B", "failure", "http://example.com"),
      status("x".repeat(500), "failure"),
    ], PAGE);
    expect(failed.map(({ url }) => url)).toEqual([PAGE, PAGE, PAGE]);
    expect(failed.map(({ name }) => name)).toEqual(["ab", "Unnamed check", "x".repeat(120)]);
  });

  it("lists a bounded number of failures but counts them all", () => {
    const result = summarizeChecks(Array.from({ length: 30 }, (_, i) => run(`${i}`, "failure")), [], PAGE);
    expect(result.failed).toHaveLength(MAX_FAILED_CHECKS_LISTED);
    expect(result.failedCount).toBe(30);
  });
});

it("lastPushedCommit follows the changes to the pull request, the sync branch, or the linked branch", () => {
  const linked = { repo: "acme/app", branch: "main", lastSyncedSha: "main", lastSyncedAt: 1 };
  const diverged = { ...linked, syncBranchSha: "sync", syncBranchAt: 2 };
  const pullRequest = { number: 1, url: "https://github.com/acme/app/pull/1", branch: "pr", headSha: "pr", headAt: 3, baseMoved: false };
  expect(lastPushedCommit(linked)).toEqual({ sha: "main", sentAt: 1 });
  expect(lastPushedCommit(diverged)).toEqual({ sha: "sync", sentAt: 2 });
  expect(lastPushedCommit({ ...diverged, pullRequest })).toEqual({ sha: "pr", sentAt: 3 });
});
