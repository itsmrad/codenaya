import { describe, expect, it } from "vitest";

import { goalCreditsLine, goalShown, goalStatusLine } from "./goal";

const goal = { status: "active" as const, round: 2, maxRounds: 5, creditsUsed: 1, maxCredits: 20, ownKey: false, updatedAt: 100 };

describe("the goal above the message box", () => {
  it("says its round, or why it ended", () => {
    expect(goalStatusLine(goal, {})).toBe("Round 2 of 5");
    expect(goalStatusLine(goal, { waiting: true })).toBe("Round 2 of 5, waiting");
    expect(goalStatusLine({ ...goal, status: "reached" }, {})).toBe("Goal reached.");
    expect(goalStatusLine({ ...goal, status: "stopped", endReason: "You stopped it." }, { running: true })).toBe(
      "Goal stopped. You stopped it. The round that is going finishes.",
    );
  });

  it("says what it used, unless the key is the user's own", () => {
    expect(goalCreditsLine(goal)).toBe("1 of 20 credits");
    expect(goalCreditsLine({ ...goal, status: "reached" })).toBe("1 credit used");
    expect(goalCreditsLine({ ...goal, ownKey: true })).toBeNull();
  });

  it("stays while it runs, and after it ends until the user writes again", () => {
    const later = [{ role: "user", _creationTime: 200 }];
    expect(goalShown(goal, later)).toBe(true);
    expect(goalShown({ ...goal, status: "reached" }, [{ role: "assistant", _creationTime: 200 }])).toBe(true);
    expect(goalShown({ ...goal, status: "reached" }, later)).toBe(false);
  });
});
