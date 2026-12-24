import { describe, expect, it } from "vitest";

import { type AgentStep, changedCount, toolLabels } from "./shared";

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
