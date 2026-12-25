import { describe, expect, it } from "vitest";

import { type AgentStep, BUILD_CHECK_UNFINISHED, BUILD_VERIFIED, turnHeartbeat } from "./agent-steps";
import { changedFiles, lineLabel, liveStepLabel, quietRows, rows, splitKeptText } from "./run-rows";

const tool = (id: string, name: string, targets: string[] = [], extra: Partial<AgentStep> = {}): AgentStep => ({
  id, kind: "tool", tool: name, targets, status: "done", startedAt: 0, endedAt: 4_000, ...extra,
});
const running = { status: "running", endedAt: undefined } as const;
const words = (id: string, text: string): AgentStep => ({ id, kind: "thinking", words: true, text, status: "done", startedAt: 0 });
const thought = (id: string, text: string): AgentStep => ({ id, kind: "thinking", text, status: "done", startedAt: 0 });

/** Rows in short: words as their text, work as its summary and the ids of its lines, the current step as its label. */
const shape = (steps: AgentStep[], live = false, failed = false) =>
  rows({ steps, failed }, live).map((row) =>
    row.kind === "words" ? row.text
      : row.kind === "work" ? [row.summary, ...row.lines.map((line) => line.key)]
      : row.kind === "added" ? `added ${row.key}`
      : row.line && `now ${row.line.key}`);

describe("rows", () => {
  const read = tool("read", "readFiles", ["a.ts", "b.ts"]);
  const edit = tool("edit", "updateFile", ["a.ts"]);
  const badCheck = tool("check", "checkBuild", [], { status: "error", error: "Error: Build failed." });

  it.each<{ name: string; steps: AgentStep[]; live?: boolean; failed?: boolean; expected: unknown[] }>([
    { name: "no steps", steps: [], expected: [] },
    { name: "no steps yet", steps: [turnHeartbeat(0)], live: true, expected: [null] },
    { name: "tools, then the final text", steps: [read, edit], expected: [["Wrote 1 file, read 2 files", "read", "edit"]] },
    {
      name: "words between tools",
      steps: [words("w1", "I will read it."), read, words("w2", "Now the fix."), edit],
      expected: ["I will read it.", ["Read 2 files", "read"], "Now the fix.", ["Wrote 1 file", "edit"]],
    },
    {
      name: "a failed tool the agent fixed later",
      steps: [badCheck, edit, tool("again", "checkBuild", [], { text: BUILD_VERIFIED })],
      expected: [["Wrote 1 file, ran 2 commands", "check", "edit", "again"]],
    },
    {
      name: "a run stopped midway: the open step neither finished nor failed",
      steps: [read, tool("write", "writeFiles", ["c.ts"], running)],
      expected: [["Read 2 files", "read", "write"]],
    },
    {
      name: "a failed run",
      steps: [read, tool("write", "writeFiles", ["c.ts"], running)], failed: true,
      expected: [["Read 2 files", "read", "write"]],
    },
    { name: "a lost run that only thought", steps: [turnHeartbeat(0), thought("t", "Hm")], failed: true, expected: [["Thought", "t"]] },
    { name: "a plan reply", steps: [thought("t", "Hm"), read], expected: [["Read 2 files", "t", "read"]] },
    {
      name: "a swarm",
      steps: [thought("swarm-solo", "Building solo: small"), tool("d", "delegateTasks", ["Hero", "Footer"])],
      expected: [["1 step", "swarm-solo", "d"]],
    },
    {
      name: "an old message: its joined words and reasoning have no mark",
      steps: [thought("thinking-1", "I will read it.\n\nHm"), read, tool("r2", "readFiles", ["c.ts"])],
      expected: [["Read 3 files", "thinking-1", "read"]],
    },
    {
      name: "a live run: finished work, then one current row",
      steps: [read, tool("w1", "writeFiles", ["c.ts"], running), tool("w2", "writeFiles", ["d.ts"], running)], live: true,
      expected: [["Read 2 files", "read"], "now w2"],
    },
  ])("$name", ({ steps, live, failed, expected }) => expect(shape(steps, live, failed)).toEqual(expected));

  it("counts a picture the agent made as a written file", () => {
    const made = tool("img", "createImage", ["public/hero.png"]);
    expect(shape([made])).toEqual([["Wrote 1 file", "img"]]);
    expect(changedFiles([made])).toEqual(["public/hero.png"]);
    expect(lineLabel({ key: "img", step: made, targets: made.targets! }, false)).toBe("Created picture");
  });

  it("says that a helper waits for the user", () => {
    const asking = tool("ask", "askUser", [], running);
    expect(liveStepLabel([asking])).toBe("Waiting for your answer…");
    expect(rows({ steps: [asking] }, false)).toMatchObject([{ lines: [{ step: { error: "Stopped" } }] }]);
    expect(lineLabel({ key: "ask", step: tool("ask", "askUser"), targets: [] }, false)).toBe("Asked you");
  });

  it("says how long a stretch of work took", () => {
    expect(rows({ steps: [read, { ...edit, startedAt: 4_000, endedAt: 31_000 }] }, false)).toMatchObject([{ kind: "work", duration: "31s" }]);
  });

  it("names a failed build, but not a check that could not run", () => {
    const label = (error: string) => lineLabel({ key: "check", step: { ...badCheck, error }, targets: [] }, false);
    expect(label("Error: Build failed.")).toBe("The build failed");
    expect(label("Error: The app does not open correctly. Fix this")).toBe("The app does not open");
    expect(label(`${BUILD_CHECK_UNFINISHED}: no sandbox`)).toBe("Checked build");
  });

  it("places what the user added where the agent read it, never in a fold", () => {
    const at = (step: AgentStep, startedAt: number) => ({ ...step, startedAt });
    const added = [{ id: "m1", at: 5 }, { id: "m2", at: 20 }];
    const kinds = (steps: AgentStep[], live: boolean) => rows({ steps, added }, live).map(({ kind, key }) => `${kind} ${key}`);
    expect(kinds([at(read, 1), at(edit, 10)], false)).toEqual(["work work-first", "added m1", "work work-edit", "added m2"]);
    expect(kinds([at(read, 1)], true)).toEqual(["work work-first", "added m1", "added m2", "current current"]);
  });

  it("keeps the keys of a live run's rows from step to step, so none mounts again", () => {
    const keys = (steps: AgentStep[]) => rows({ steps }, true).map((row) => row.key);
    expect(keys([read])).toEqual(["work-first", "current"]);
    expect(keys([read, { ...edit, ...running }])).toEqual(["work-first", "current"]);
    expect(keys([read, edit])).toEqual(["work-first", "current"]);
  });

  it("says when a step holds only the start of a long text", () => {
    expect(shape([words("w", "x".repeat(2_000)), read])[0]).toBe(`${"x".repeat(2_000)}…`);
  });
});

it("labels what a live run is doing", () => {
  expect(liveStepLabel([])).toBe("Thinking…");
  expect(liveStepLabel([tool("a", "createFiles", ["src/page.tsx"], running)])).toBe("Creating page.tsx…");
  expect(liveStepLabel([tool("a", "writeFiles", ["src/a.ts", "b.ts", "c.ts"], running)])).toBe("Writing a.ts and 2 more…");
  expect(liveStepLabel([tool("a", "readFiles", ["a.ts", "b.ts"], running)])).toBe("Reading 2 files…");
  expect(liveStepLabel([tool("a", "handOff", [], running)])).toBe("Handing work to another bot…");
  expect(liveStepLabel([tool("a", "saveNotes", [], running)])).toBe("Saving notes…");
  expect(liveStepLabel([tool("a", "suggestWork", [], running)])).toBe("Saving suggestions…");
});

it("splits off only a marked text its run left unfinished", () => {
  const read = tool("read", "readFiles");
  // Kept whole, however long: no mark that it was cut.
  for (const text of ["I was", "x".repeat(5_000)]) {
    expect(splitKeptText([read, words("partial-2", text)])).toEqual({ steps: [read], keptText: text });
  }
  for (const last of [words("words-1", "Next"), thought("partial-2", "Old")]) {
    expect(splitKeptText([read, last])).toEqual({ steps: [read, last], keptText: "" });
  }
});

it("lists a run's changed files once, without deleted ones", () => {
  expect(changedFiles([
    tool("a", "writeFiles", ["a.ts", "b.ts"]),
    tool("b", "updateFile", ["a.ts"]),
    tool("c", "renameFile", ["b.ts", "c.ts"]),
    tool("d", "deleteFiles", ["d.ts"]),
    tool("e", "updateFile", ["e.ts"], { status: "error", error: "Error" }),
    tool("f", "github__create_file", ["f.ts"]),
  ])).toEqual(["a.ts", "b.ts", "c.ts"]);
});

it("keeps the words, each failed step and the current one in a quiet chat", () => {
  const failed = (id: string) => tool(id, "updateFile", [`${id}.ts`], { status: "error", error: "Error: no" });
  const steps = [words("w", "Now the fix."), tool("a", "readFiles", ["a.ts"]), failed("b"), thought("t", "Hm"), failed("c"), words("w2", "Next."), tool("d", "updateFile", ["d.ts"]), tool("e", "updateFile", ["e.ts"], running)];
  expect(quietRows(rows({ steps }, true)).map((row) => row.kind === "work" ? [row.key, ...row.lines.map(({ key }) => key)] : row.key))
    .toEqual(["w", ["b", "b"], ["c", "c"], "w2", "current"]);
});
