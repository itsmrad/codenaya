import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type AgentStep, BUILD_VERIFIED, FIRST_STEP_HINT_MS, SLOW_RUN_MS, turnHeartbeat } from "../agent-steps";
import type { Id } from "../../../../convex/_generated/dataModel";
import { rows as runRows } from "../run-rows";
import { AgentRun, AgentRunLog } from "./agent-run";
import { ProofPointList } from "./proof-point-list";
import { RunTodoList } from "./run-todo-list";

// The run diff loads from Convex; the header under test doesn't need it.
vi.mock("../hooks/use-checkpoints", () => ({ useRunChanges: () => undefined, useRestoreInfo: () => undefined }));
// So does the text a live run writes.
const liveText = vi.hoisted((): { current: { text: string } | null } => ({ current: null }));
vi.mock("../hooks/use-conversations", async (original) => ({
  ...(await original<object>()),
  useLiveText: (reply: object | null) => (reply ? liveText.current : undefined),
}));

const step = (id: string, tool: string, status: AgentStep["status"], extra: Partial<AgentStep> = {}): AgentStep => ({
  id,
  kind: "tool",
  tool,
  status,
  startedAt: 0,
  endedAt: 1_000,
  ...extra,
});

const header = (steps: AgentStep[], props: Partial<Parameters<typeof AgentRun>[0]> = {}) =>
  renderToStaticMarkup(createElement(AgentRun, { steps, status: "completed", startedAt: 0, completedAt: 1_000, ...props }));

describe("AgentRun header", () => {
  it("reports a fixed build instead of counting its failed checks as errors", () => {
    const html = header([
      step("a", "checkBuild", "error", { error: "Error: Build failed." }),
      step("b", "updateFile", "done", { targets: ["src/App.tsx"] }),
      step("c", "checkBuild", "error", { error: "Error: Build failed." }),
      step("d", "updateFile", "done", { targets: ["src/App.tsx"] }),
      step("e", "checkBuild", "done", { text: BUILD_VERIFIED }),
    ]);
    expect(html).toContain("fixed the build");
    expect(html).not.toMatch(/\d+ errors?</);
  });

  it("still counts a build error the agent did not fix", () => {
    const html = header([step("a", "checkBuild", "error", { error: "Error: Build failed." })]);
    expect(html).not.toMatch(/fixed/i);
    expect(html).toContain("1 error");
  });

  it("never reads as a success when the run failed, also with no failed step", () => {
    const steps = [step("a", "readFiles", "done", { targets: ["a.ts"] })];
    expect(header(steps)).toMatch(/<svg[^>]*text-success.*Worked for 1s/);
    for (const previewErrors of [undefined, { count: 1, fix: null }]) {
      const html = header(steps, { failed: true, previewErrors });
      expect(html).toContain("Failed after 1s");
      expect(html).toMatch(/<svg[^>]*text-destructive/);
      expect(html).not.toMatch(/text-success|Worked|Finished/);
    }
  });

  it("counts every file a call changed, a renamed one once", () => {
    expect(header([
      step("a", "createFiles", "done", { targets: ["a.ts", "b.ts"] }),
      step("b", "updateFile", "done", { targets: ["a.ts"] }),
      step("c", "renameFile", "done", { targets: ["old.ts", "new.ts"] }),
    ])).toContain(">3 files<");
  });
});

describe("what the last check looked at", () => {
  const checks = { checked: ["types", "first page opens"], notChecked: ["forms and clicks", "other pages"] };
  const write = step("a", "updateFile", "done", { targets: ["src/App.tsx"] });
  const verified = step("b", "checkBuild", "done", { text: BUILD_VERIFIED, checks });
  const words = (html: string) => html.replace(/<[^>]+>/g, "");

  it("stands under a finished run, folded or not", () => {
    expect(words(header([write, verified]))).toContain("Checked: types, first page opensNot checked: forms and clicks, other pages");
  });

  it("claims nothing when the check did not finish", () => {
    const html = words(header([write, { ...verified, checks: { ...checks, checked: [] } }]));
    expect(html).toContain("Not checked: forms and clicks, other pages");
    expect(html).not.toContain("Checked:");
  });

  it("is left out when files changed after it, while the run goes, and for older runs", () => {
    for (const html of [
      header([verified, { ...write, id: "c" }]),
      header([write, verified], { status: "processing" }),
      header([write, { ...verified, checks: undefined }]),
    ]) expect(words(html)).not.toContain("Not checked:");
  });
});

describe("a message added to the run", () => {
  const added = [{ id: "m1", at: 5, node: "Use blue" }];
  const steps = [step("a", "readFiles", "done", { targets: ["a.ts"] }), step("b", "updateFile", "done", { startedAt: 10, targets: ["b.ts"] })];

  it("sits between the steps while the run is open, and stays in view when it is folded", () => {
    expect(header(steps, { added, status: "processing" })).toMatch(/a\.ts[^]*Use blue[^]*b\.ts/);
    const folded = header(steps, { added });
    expect(folded).toMatch(/data-state="closed"/);
    expect(folded.split("Use blue")).toHaveLength(2);
  });
});

// #478: a live run that has gone quiet shows an honest status line.
describe("AgentRun while live", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const live = (steps: AgentStep[], elapsed: number, more: Partial<Parameters<typeof AgentRun>[0]> = {}) => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000 + elapsed);
    return renderToStaticMarkup(
      createElement(AgentRun, { steps, status: "processing", startedAt: 1_000_000, model: "Claude Haiku 5.5", ...more }),
    );
  };

  it("shows only the loader and timer at first, with an empty live region ready", () => {
    const html = live([], 5_000);
    expect(html).toContain("Thinking…");
    expect(html).toContain('<p role="status" class="sr-only"></p>');
  });

  it("says that it is writing while text comes in, but names a running step first", () => {
    const ids = { messageId: "m1", projectId: "p1" } as Partial<Parameters<typeof AgentRun>[0]>;
    const label = (steps: AgentStep[], text: string) => {
      liveText.current = { text };
      return renderToStaticMarkup(createElement(AgentRun, { steps, status: "processing", startedAt: Date.now(), ...ids }));
    };
    expect(label([], "I built")).toContain("Writing…");
    expect(label([], "")).toContain("Thinking…");
    expect(label([step("a", "readFiles", "running", { targets: ["a.ts"], endedAt: undefined })], "I built")).toContain(">Reading a.ts<");
    liveText.current = null;
  });

  it("explains a long first step under the row", () => {
    const html = live([], FIRST_STEP_HINT_MS + 1_000);
    expect(html).toMatch(/role="status"[^>]*>Planning the work\. The first step can take a minute or two\.</);
  });

  it("says when the run is taking longer than usual", () => {
    expect(live([], SLOW_RUN_MS + 1_000)).toContain("Taking longer than usual");
  });

  it("doesn't call a run slow that waits for its helpers", () => {
    const html = live([step("a", "delegateTasks", "done", { startedAt: 1_000_000, endedAt: 1_000_000 })], SLOW_RUN_MS * 3, { waitsFor: "helpers" });
    expect(html).toContain("Waiting for helpers…");
    expect(html).not.toContain("Taking longer");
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
      createElement(AgentRunLog, { list: runRows({ steps: [step("d", "delegateTasks", status, { targets: ["Hero section", "Pricing table", "Footer"] })] }, true), live: true }),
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
    rows: renderToStaticMarkup(createElement(AgentRunLog, { list: runRows({ steps, failed: props.failed }, false), live: false })),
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

describe("the task checklist (#257)", () => {
  const steps = [step("a", "updateFile", "done", { targets: ["src/App.tsx"] })];
  const todos = [
    { title: "Lay out the page", status: "done" as const },
    { title: "Add the form", status: "in_progress" as const },
    { title: "Check the build", status: "pending" as const },
  ];

  it("leaves a run without a list exactly as before", () => {
    for (const status of ["processing", "completed", "cancelled"] as const) {
      vi.useFakeTimers({ toFake: ["Date"] });
      expect(header(steps, { status, todos: [] })).toBe(header(steps, { status }));
      vi.useRealTimers();
    }
  });

  it("says in the header which item is being worked on, and each item's state in words", () => {
    const html = header(steps, { status: "processing", todos });
    expect(html).toContain("Step 2 of 3 · Add the form");
    expect(html).toContain('aria-label="Tasks"');
    expect(html).toMatch(/In progress: <\/span>(<!-- -->)?Add the form/);
    expect(html).toMatch(/To do: <\/span>(<!-- -->)?Check the build/);
  });

  it.each([
    ["askUser", "Waiting for your answer"],
    ["requestEnvVar", "Asking for"],
    ["supabase__execute_sql", "Calling supabase"],
  ])("keeps the %s step in the live line while it may wait for the user", (tool, words) => {
    const html = header([...steps, step("b", tool, "running")], { status: "processing", todos });
    expect(html).not.toContain("Step 2 of 3");
    expect(html).toContain(words);
  });

  it("does not show an open item of a stopped run as done or still going", () => {
    // An ended run is folded; the list is inside the fold.
    const html = header(steps, { status: "cancelled", todos });
    expect(html).not.toContain("Step 2 of 3");
    expect(renderToStaticMarkup(createElement(RunTodoList, { todos, live: false }))).toMatch(/Not finished: <\/span>(<!-- -->)?Add the form/);
  });
});

describe("what a run has to prove (#348)", () => {
  const proofPoints = [
    { text: "The form asks for a name", status: "verified" as const },
    { text: "Sending it shows a thank you", status: "unchecked" as const },
  ];

  it("stands in the checklist's place, so there is one list", () => {
    const html = header([], { status: "processing", todos: [{ title: "Add the form", status: "pending" as const }], proofPoints });
    expect(html).toContain('aria-label="What this run should prove"');
    expect(html).not.toContain('aria-label="Tasks"');
    expect(html).toContain("Verified");
    expect(html).not.toContain("Not checked");
  });

  it("says after the run what was not checked", () => {
    expect(renderToStaticMarkup(createElement(ProofPointList, { points: proofPoints, live: false }))).toContain("Not checked");
  });

  const failed = { text: "Sending it shows a thank you", status: "failed" as const, note: "The text did not come up.", steps: ['Click "<b>Send</b>"'], changed: true as const };
  const receipt = (extra: object = {}) => header([], { status: "completed", projectId: "p1" as Id<"projects">, proofPoints: [proofPoints[0], failed], proofPictureUrls: [null, "https://pictures.example/1"], ...extra });

  it("keeps the receipt in view after the run, with its steps as text, its picture and who chose the steps", () => {
    const html = receipt();
    expect(html).toContain('aria-label="What this run proved"');
    expect(html).toContain("Click &quot;&lt;b&gt;Send&lt;/b&gt;&quot;");
    expect(html).toContain("The agent changed these steps after the first try.");
    expect(html).toContain('src="https://pictures.example/1"');
    expect(html).toContain("The agent chose the steps.");
  });

  it("says when a picture goes, and when it is gone", () => {
    expect(receipt()).toMatch(/This picture goes once (<!-- -->)?10(<!-- -->)? newer runs/);
    const gone = receipt({ proofPoints: [{ ...failed, pictureGone: true as const }], proofPictureUrls: [null] });
    expect(gone).toContain("The picture is gone.");
    expect(gone).not.toContain("<img");
  });

  it("says of a run stopped halfway that nothing was tried", () => {
    const html = receipt({ status: "cancelled", proofPoints: [proofPoints[1]], proofPictureUrls: undefined, proofTried: false });
    expect(html).toContain("Not checked");
    expect(html).toContain("This run ended before its points were tried in the app.");
    expect(html).not.toContain("The agent chose the steps.");
  });

  it("offers to fix only a failed point, and only where the chat can be written in", () => {
    expect(receipt({ canFixPoints: true }).match(/Fix this one: /g)).toHaveLength(1);
    expect(receipt({ canFixPoints: true })).toContain('aria-label="Fix this one: Sending it shows a thank you"');
    expect(receipt()).not.toContain("Fix this one");
  });
});
