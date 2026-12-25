import { describe, expect, it } from "vitest";

import { parseProofPoints } from "./inngest/lib/proof-points";
import type { AgentStep } from "./agent-steps";
import { PROOF_OUTDATED, clampProofTexts, currentProof, fixPointMessage, proofNote, proofOutcome } from "./proof-points";

describe("proof points", () => {
  it("keeps at most five short, different lines", () => {
    expect(clampProofTexts(["  a\n b ", "a b", "", "x".repeat(200), "c", "d", "e", "f"])).toEqual(["a b", "x".repeat(100), "c", "d", "e"]);
  });

  it("reads only the list items of the model's answer", () => {
    expect(parseProofPoints("Here you go:\n- The form has a name field\n* Sending it shows a thank you\n2. A wrong email is refused\nDone.")).toEqual([
      "The form has a name field", "Sending it shows a thank you", "A wrong email is refused",
    ]);
    expect(parseProofPoints("NONE")).toEqual([]);
  });
});

describe("currentProof", () => {
  const points = [{ text: "A", status: "verified" as const }, { text: "B", status: "unchecked" as const, note: "It took too long." }];
  const call = (tool: string, startedAt: number): AgentStep => ({ id: `${tool}${startedAt}`, kind: "tool", tool, status: "done", startedAt });

  it("holds while nothing was written after the check, also in the turn of the check", () => {
    expect(currentProof(points, 50, [call("editFile", 10), call("checkBuild", 10), call("readFiles", 60)])).toBe(points);
    expect(currentProof(points, undefined, [call("editFile", 10)])).toBe(points);
  });

  it.each([
    ["later in the same turn", [call("checkBuild", 10), call("editFile", 10)]],
    ["before a check that did not try the points", [call("checkBuild", 10), call("editFile", 60), call("checkBuild", 70)]],
    ["after steps that are no longer kept", [call("editFile", 60)]],
  ])("counts for nothing once a file was written %s", (_case, steps) => {
    expect(currentProof(points, 50, steps)).toEqual([{ text: "A", status: "unchecked", note: PROOF_OUTDATED }, points[1]]);
  });
});

describe("what the points come to", () => {
  const of = (...statuses: Array<"verified" | "failed" | "unchecked">) => statuses.map((status, index) => ({ text: `Point ${index + 1}`, status }));

  it("says a failure first, then how many are verified, and nothing when all are", () => {
    expect(proofOutcome(of("verified", "failed", "unchecked", "verified"))).toBe("1 of 4 points failed");
    expect(proofOutcome(of("verified", "verified", "unchecked", "verified"))).toBe("3 of 4 points verified");
    expect(proofOutcome(of("verified", "verified"))).toBeNull();
  });

  it("names them in the reply, as text", () => {
    expect(proofNote(of("verified", "failed", "unchecked"))).toBe("**Points:** 1 of 3 points failed.\n\nFailed:\n- Point 2\n\nNot checked:\n- Point 3");
    expect(proofNote([{ text: "[x](javascript:1)", status: "failed" }])).toContain("\\[x\\](javascript:1)");
    expect(proofNote(of("verified"))).toBeUndefined();
  });

  it("asks to fix that point and nothing else", () => {
    expect(fixPointMessage({ text: "It says thanks", note: "The text did not come up." })).toBe(
      "Fix this one point: It says thanks\n\nWhat the check in the app found: The text did not come up.\n\nLeave everything else as it is.");
  });
});
