import { describe, expect, it } from "vitest";

import type { TryStep } from "@/features/sandbox-preview/server/open-app";

import { createProofChecks, describeTryStep, proofReport } from "./proof-checks";

const look = (target: string): TryStep => ({ action: "look", target });
const ran = proofReport([{ status: "failed", note: "It took too long." }], false);

describe("the points of a run over its checks", () => {
  it("has nothing to try without points or without steps", () => {
    expect(createProofChecks([]).take([{ point: 1, steps: [look("a")] }])).toBeNull();
    expect(createProofChecks(["A"]).take(undefined)).toBeNull();
    expect(createProofChecks(["A"]).take([{ point: 7, steps: [look("a")] }])).toBeNull();
  });

  it("allows one correction, keeps the steps left out, and says which changed", () => {
    const checks = createProofChecks(["A", "B"]);
    expect(checks.take([{ point: 1, steps: [look("a")] }, { point: 2, steps: [look("b")] }])).toMatchObject({ changed: [false, false], retry: false });
    checks.note(ran);
    expect(checks.take([{ point: 1, steps: [look("c")] }])).toEqual({ steps: [[look("c")], [look("b")]], changed: [true, false], retry: true });
    checks.note(ran);
    expect(checks.take([{ point: 1, steps: [look("d")] }])).toBeNull();
  });

  it("does not count a check that never came to the points", () => {
    const checks = createProofChecks(["A"]);
    for (let check = 0; check < 3; check++) {
      expect(checks.take([{ point: 1, steps: [look("a")] }])).toMatchObject({ retry: false, changed: [false] });
      checks.note("Error: Build failed.");
    }
  });
});

it("tells the agent what came of each point, and when to leave it", () => {
  expect(ran).toContain("1. FAILED: It took too long.");
  expect(ran).toContain("Correct that once");
  expect(proofReport([{ status: "failed", note: "x" }], true)).toContain("last time");
  expect(proofReport([{ status: "verified" }], false).trim().split("\n")).toEqual(["Points of the user, tried in the app:", "1. verified"]);
});

it("describes a step in one short line", () => {
  expect(describeTryStep({ action: "type", target: "Name", text: "Ada\nLovelace" })).toBe('Type "Ada Lovelace" in "Name"');
  expect(describeTryStep(look("x".repeat(200)))).toHaveLength("Look for ".length + 82);
});
