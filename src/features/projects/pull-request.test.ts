import { describe, expect, it } from "vitest";

import { changedFiles, pullRequestBody, pullRequestTitle } from "./pull-request";

const facts = { runs: [], more: false, files: [], fromSyncBranch: false };

describe("pull request text (ADR 0018)", () => {
  it("claims a passing build only for a run that recorded one", () => {
    const body = pullRequestBody({
      ...facts,
      runs: [
        { prompt: "Checked", verdict: "verified" },
        { prompt: "Static only", verdict: "unverified" },
        { prompt: "Broken", verdict: "errors" },
        { prompt: "Swarm", verdict: null },
      ],
    });
    expect(body).toContain("- Checked (build check passed during the run)");
    expect(body).toContain("- Static only (no passing build check)");
    expect(body).toContain("- Broken (ended with unresolved errors)");
    expect(body).toContain("- Swarm (no build check result recorded)");
    expect(body.match(/passed/g)).toHaveLength(1);
    expect(body).toContain("Nothing was run again for this pull request");
  });

  it("says when changes were made by hand, and bounds a long file list", () => {
    const files = Array.from({ length: 130 }, (_, i) => ({ path: `f${i}.ts`, change: "added" as const }));
    const body = pullRequestBody({ ...facts, files });
    expect(body).toContain("None: these changes were made by hand.");
    expect(body).toContain("## Files changed (130)");
    expect(body).toContain("…and 30 more");
    expect(body).not.toContain("f129.ts");
  });

  it("keeps a prompt from mentioning people or closing issues", () => {
    const body = pullRequestBody({ ...facts, runs: [{ prompt: "@octocat closes #12", verdict: null }] });
    // Shown as typed, but no longer a mention or a reference.
    expect(body).toContain("@\u200boctocat closes #\u200b12");
    expect(body).not.toMatch(/@octocat|#12/);
  });

  it("titles one run by its prompt and several by their number", () => {
    expect(pullRequestTitle({ runs: [{ prompt: "Add a footer\nplease", verdict: null }], more: false })).toBe("Add a footer");
    expect(pullRequestTitle({ runs: [], more: false })).toBe("Manual edits from Codenaya");
    expect(
      pullRequestTitle({ runs: [{ prompt: "a", verdict: null }, { prompt: "b", verdict: null }], more: false }),
    ).toBe("2 agent runs from Codenaya");
  });

  it("lists added, changed and removed paths", () => {
    expect(
      changedFiles(new Map([["a", "1"], ["b", "1"], ["c", "1"]]), new Map([["a", "1"], ["b", "2"], ["d", "1"]])),
    ).toEqual([
      { path: "b", change: "changed" },
      { path: "c", change: "removed" },
      { path: "d", change: "added" },
    ]);
  });
});
