import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type AgentStep, BUILD_VERIFIED, FIRST_STEP_HINT_MS, SLOW_RUN_MS, turnHeartbeat } from "../agent-steps";
import { AgentRun, AgentRunLog } from "./agent-run";

// The run diff loads from Convex; the header under test doesn't need it.
vi.mock("../hooks/use-checkpoints", () => ({ useRunChanges: () => undefined }));

const step = (id: string, tool: string, status: AgentStep["status"], extra: Partial<AgentStep> = {}): AgentStep => ({
  id,
  kind: "tool",
  tool,
  status,
  startedAt: 0,
  endedAt: 1_000,
  ...extra,
});

const header = (steps: AgentStep[]) =>
  renderToStaticMarkup(createElement(AgentRun, { steps, status: "completed", startedAt: 0, completedAt: 1_000 }));

describe("AgentRun header", () => {
  it("reports a fixed build instead of counting its failed checks as errors", () => {
    const html = header([
      step("a", "checkBuild", "error", { error: "Error: Build failed." }),
      step("b", "updateFile", "done", { targets: ["src/App.tsx"] }),
      step("c", "checkBuild", "error", { error: "Error: Build failed." }),
      step("d", "updateFile", "done", { targets: ["src/App.tsx"] }),
      step("e", "checkBuild", "done", { text: BUILD_VERIFIED }),
    ]);
    expect(html).toContain("Fixed the build");
    expect(html).not.toMatch(/\d+ errors?</);
  });

  it("still counts a build error the agent did not fix", () => {
    const html = header([step("a", "checkBuild", "error", { error: "Error: Build failed." })]);
    expect(html).not.toContain("Fixed");
    expect(html).toContain("1 error");
  });
});

// #478: a live run that has gone quiet shows an honest status line.
describe("AgentRun while live", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const live = (steps: AgentStep[], elapsed: number) => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000 + elapsed);
    return renderToStaticMarkup(
      createElement(AgentRun, { steps, status: "processing", startedAt: 1_000_000, model: "Claude Haiku 5.5" }),
    );
  };

  it("shows only the loader and timer at first, with an empty live region ready", () => {
    const html = live([], 5_000);
    expect(html).toContain("Thinking…");
    expect(html).toContain('<p role="status" class="sr-only"></p>');
  });

  it("explains a long first step under the row", () => {
    const html = live([], FIRST_STEP_HINT_MS + 1_000);
    expect(html).toMatch(/role="status"[^>]*>Planning the work\. The first step can take a minute or two\.</);
  });

  it("says when the run is taking longer than usual", () => {
    expect(live([], SLOW_RUN_MS + 1_000)).toContain("Taking longer than usual");
  });

  it("stays quiet while steps keep arriving", () => {
    const html = live([step("a", "writeFiles", "running", { startedAt: 1_000_000 + 25_000, endedAt: undefined })], 30_000);
    expect(html).toContain('<p role="status" class="sr-only"></p>');
  });

  it("counts a turn start as progress, without showing it as a row (#493)", () => {
    const html = live([turnHeartbeat(1_000_000 + SLOW_RUN_MS)], SLOW_RUN_MS + 30_000);
    expect(html).not.toContain("Taking longer");
    expect(html).not.toContain("Thought");
    expect(html).toContain("Thinking…");
  });

  it("shows no hint once the run has finished", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000 + SLOW_RUN_MS * 2);
    const html = renderToStaticMarkup(
      createElement(AgentRun, { steps: [], status: "completed", startedAt: 1_000_000, completedAt: 1_000_000 + 10_000 }),
    );
    expect(html).not.toContain("Taking longer");
    expect(html).not.toContain("Planning the work");
  });
});

describe("delegateTasks row", () => {
  const log = (status: AgentStep["status"]) =>
    renderToStaticMarkup(
      createElement(AgentRunLog, { steps: [step("d", "delegateTasks", status, { targets: ["Hero section", "Pricing table", "Footer"] })], live: true }),
    );

  it("counts tasks while delegating and once delegated", () => {
    expect(log("running")).toContain("Delegating 3 tasks");
    expect(log("done")).toContain("Delegated 3 tasks");
  });
});

// A step still open when its run ended never finished, so it never gets its finished label.
describe("an unfinished step in an ended run", () => {
  const open = (tool: string, targets: string[]) =>
    step("w", tool, "running", { targets, endedAt: undefined });
  // An ended run renders collapsed, so its rows are read from the log it shares them with.
  const run = (props: Partial<Parameters<typeof AgentRun>[0]>, steps = [open("writeFiles", ["src/App.tsx"])]) => ({
    header: renderToStaticMarkup(
      createElement(AgentRun, { steps, status: "cancelled", startedAt: 0, completedAt: 1_000, ...props }),
    ),
    rows: renderToStaticMarkup(createElement(AgentRunLog, { steps, live: false, failed: props.failed })),
  });

  it("reads as stopped when the run was stopped, including in old messages", () => {
    const { header, rows } = run({});
    expect(rows).toContain("Stopped writing");
    expect(rows).toContain("App.tsx");
    expect(rows).not.toContain("Wrote");
    expect(rows).not.toContain("animate-spin");
    expect(rows).not.toContain("text-destructive");
    expect(header).toContain("Stopped after 1 step");
    expect(header).not.toContain("1 error");
  });

  it("reads as failed when the run failed", () => {
    const { header, rows } = run({ status: "completed", failed: true });
    expect(rows).toContain("Failed writing");
    expect(rows).not.toContain("Wrote");
    expect(rows).toContain("text-destructive");
    expect(header).toContain("1 error");
  });

  it("reads the same once the ending has closed the step", () => {
    const closed = (error: string) => [step("w", "writeFiles", "error", { targets: ["src/App.tsx"], error })];
    const stopped = run({}, closed("Stopped"));
    expect(stopped.rows).toContain("Stopped writing");
    expect(stopped.rows).not.toContain("text-destructive");
    expect(stopped.header).not.toContain("1 error");
    expect(run({ status: "completed", failed: true }, closed("Interrupted")).rows).toContain("Failed writing");
  });

  it("covers every kind of tool label", () => {
    expect(run({}, [open("delegateTasks", ["Hero", "Footer"])]).rows).toContain("Stopped delegating 2 tasks");
    expect(run({}, [open("github__create_issue", ["create_issue"])]).rows).toContain("Stopped calling github");
    expect(run({}, [open("checkBuild", [])]).rows).toContain("Stopped checking build");
  });

  it("keeps finished steps and ordinary tool errors as they were", () => {
    const { rows } = run({}, [
      step("a", "updateFile", "done", { targets: ["a.ts"] }),
      step("b", "updateFile", "error", { targets: ["b.ts"], error: "Error: Patch failed" }),
    ]);
    expect(rows.match(/>Edited</g)).toHaveLength(2);
    expect(rows).toContain("Error: Patch failed");
  });
});
