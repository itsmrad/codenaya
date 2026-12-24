import { describe, expect, it } from "vitest";

import { type AgentStep, changedCount, leadUsageLine, toolLabels } from "./shared";

const step = (tool: string, targets: string[], status: AgentStep["status"] = "done"): AgentStep => ({
  id: `${tool}-${targets.join()}`,
  kind: "tool",
  tool,
  targets,
  status,
  startedAt: 0,
});

describe("changedCount", () => {
  it("counts each file the write tools touched once, and a rename as one", () => {
    expect(
      changedCount([
        step("writeFiles", ["a.ts", "b.ts"]),
        step("editFile", ["a.ts"]),
        step("renameFile", ["c.ts", "d.ts"]),
        step("deleteFiles", ["e.ts", "f.ts"]),
      ]),
    ).toBe(5);
  });

  it("leaves out reads and writes that failed", () => {
    expect(changedCount([step("readFiles", ["a.ts"]), step("editFile", ["b.ts"], "error")])).toBe(0);
  });
});

describe("toolLabels", () => {
  it("says that a run waits for the owner instead of naming the tool", () => {
    expect(toolLabels("askUser").running).toBe("Waiting for your answer");
    expect(toolLabels("startChats").running).toBe("Starting chats");
  });
});

describe("leadUsageLine", () => {
  it("says what a lead chat used of its limits", () => {
    expect(leadUsageLine({ started: 1, maxChats: 3, creditsUsed: 1200, maxCredits: 2000 })).toBe(
      "Lead chat: 1 of 3 chats started, 1,200 of 2,000 credits used",
    );
    expect(leadUsageLine({ started: 0, maxChats: 1, creditsUsed: 0, maxCredits: 1 })).toBe(
      "Lead chat: 0 of 1 chat started, 0 of 1 credit used",
    );
  });
});
