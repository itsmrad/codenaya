import { describe, expect, it } from "vitest";

import { parseProofPoints } from "./inngest/lib/proof-points";
import { clampProofTexts } from "./proof-points";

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
