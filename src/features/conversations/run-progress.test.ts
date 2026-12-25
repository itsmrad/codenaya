import { describe, expect, it } from "vitest";

import { type AgentStep, BUILD_CHECK_UNFINISHED, closeOpenSteps } from "./agent-steps";
import { progressNote, progressOfReply, progressSummary, runProgress } from "./run-progress";

const step = (tool: string, targets: string[] = [], extra: Partial<AgentStep> = {}): AgentStep => ({
  id: tool, kind: "tool", tool, targets, status: "done", startedAt: 0, ...extra,
});
const failed = (error: string) => ({ status: "error" as const, error });

describe("runProgress", () => {
  it("is undefined when a run changed nothing", () => {
    expect(runProgress()).toBeUndefined();
    expect(runProgress([
      step("readFiles", ["src/App.tsx"]),
      step("writeFiles", ["src/App.tsx"], failed("Error: locked")),
      step("delegateTasks", ["Too small to split"]),
      step("checkBuild"),
    ])).toBeUndefined();
  });

  it("tells files, tasks, service calls and the last build check", () => {
    const progress = runProgress([
      step("writeFiles", ["a.ts", "b.ts"]),
      step("editFile", ["a.ts"]),
      step("delegateTasks", ["Header", "Footer"]),
      step("github__create_issue"),
      step("github__create_issue"),
      step("checkBuild", [], failed("Error: a.ts(1,1)")),
      step("checkBuild", [], failed(BUILD_CHECK_UNFINISHED)),
    ])!;
    expect(progress).toEqual({
      files: ["a.ts", "b.ts"],
      tasks: ["Header", "Footer"],
      calls: ["github: create_issue"],
      build: { passed: false, result: "Error: a.ts(1,1)", outdated: false },
    });
    expect(progressSummary(progress)).toBe(
      "Done so far: changed a.ts, b.ts; gave 2 tasks to helpers; used github: create_issue. The last check of the app found mistakes.",
    );
    expect(progressNote(progress)).toContain("- Last build check: failed (Error: a.ts(1,1))");
  });

  it("does not pass off a check from before the last change as the state now", () => {
    const progress = runProgress([step("writeFiles", ["a.ts"]), step("checkBuild", [], { text: "Build verified" }), step("editFile", ["b.ts"])])!;
    expect(progress.build?.outdated).toBe(true);
    expect(progressSummary(progress)).toBe("Done so far: changed a.ts, b.ts.");
    expect(progressNote(progress)).toContain("before its last changes: passed (Build verified)");
  });

  it("counts a change that was cut short, which may have saved some", () => {
    expect(runProgress(closeOpenSteps([step("writeFiles", ["a.ts"], { status: "running" })], true))).toBeDefined();
  });

  it("keeps the note short", () => {
    const files = Array.from({ length: 60 }, (_, i) => `f${i}.ts`);
    expect(progressNote(runProgress([step("writeFiles", files)])!)).toContain("f39.ts and 20 more");
  });
});

describe("progressOfReply", () => {
  const steps = [step("writeFiles", ["a.ts"])];
  it.each([
    { status: "cancelled" as const, early: true },
    { ending: "error" as const, early: true },
    { ending: "credits" as const, early: true },
    { ending: "undone" as const, status: "cancelled" as const, early: false },
    { ending: "build_failed" as const, early: false },
    { status: "processing" as const, early: false },
    { early: false },
  ])("%o", ({ early, ...reply }) => {
    expect(progressOfReply({ content: "Hi", steps, ...reply }) !== undefined).toBe(early);
  });
});
