import { describe, expect, it } from "vitest";

import {
  type AgentStep,
  BUILD_CHECK_UNFINISHED,
  BUILD_NOT_CHECKED,
  BUILD_VERIFIED,
  FIRST_STEP_HINT_MS,
  LOST_RUN_MS,
  SLOW_RUN_MS,
  STALLED_RUN_MS,
  STATIC_CHECKS_FAILED,
  STATIC_CHECKS_PASSED,
  TURN_HEARTBEAT_ID,
  buildPathIndex,
  describeToolCall,
  fixedBuildErrors,
  lastRunActivity,
  previewErrorsNote,
  runWaitHint,
  runWrittenPaths,
  sanitizeAgentText,
  stepsFromResponse,
  toolResultError,
  turnHeartbeat,
  withLiveSteps,
  writtenFilePaths,
} from "./agent-steps";

const ID_A = "j977re57j3xkq2m8d4fz6t1vn0c5ab7e";
const ID_SRC = "k57abc12def34ghi56jkl78mno90pqr1";
const paths: Record<string, string> = { [ID_A]: "src/App.jsx", [ID_SRC]: "src" };
const pathOf = (id: string) => paths[id];

describe("buildPathIndex", () => {
  it("joins nested folder names", () => {
    const pathOf = buildPathIndex([
      { _id: "a", name: "src" },
      { _id: "b", name: "app", parentId: "a" },
      { _id: "c", name: "page.tsx", parentId: "b" },
    ]);
    expect(pathOf("c")).toBe("src/app/page.tsx");
    expect(pathOf("missing")).toBeUndefined();
  });
});

describe("describeToolCall", () => {
  it("resolves file ids to paths and drops unknown ids", () => {
    expect(
      describeToolCall(
        { name: "readFiles", input: { fileIds: [ID_A, "zzz"] } },
        pathOf,
      ),
    ).toEqual(["src/App.jsx"]);
  });

  it("names the file a picture goes to, not its prompt", () => {
    const input = { path: "./public/hero.png", prompt: "A kite", shape: "square" };
    expect(describeToolCall({ name: "createImage", input }, pathOf)).toEqual(["public/hero.png"]);
  });

  it("joins created file names onto the parent folder path", () => {
    expect(
      describeToolCall(
        {
          name: "createFiles",
          input: { parentId: ID_SRC, files: [{ name: "a.tsx", content: "x" }] },
        },
        pathOf,
      ),
    ).toEqual(["src/a.tsx"]);
  });

  it("names each delegated swarm task by its title", () => {
    const tasks = [{ id: "pages", title: "Pages" }, { id: "nav", title: "Navigation" }, null];
    expect(describeToolCall({ name: "delegateTasks", input: { tasks } }, pathOf)).toEqual(["Pages", "Navigation"]);
    expect(describeToolCall({ name: "delegateTasks", input: {} }, pathOf)).toEqual([]);
  });

  it("shows rename source and new name", () => {
    expect(
      describeToolCall(
        { name: "renameFile", input: { fileId: ID_A, newName: "Main.jsx" } },
        pathOf,
      ),
    ).toEqual(["src/App.jsx", "Main.jsx"]);
  });

  it("names the edited file's path", () => {
    expect(
      describeToolCall(
        { name: "editFile", input: { path: "src/App.jsx", edits: [{ oldText: "a", newText: "b" }] } },
        pathOf,
      ),
    ).toEqual(["src/App.jsx"]);
  });

  it("names path inputs (#292), normalized and without invalid ones", () => {
    expect(
      describeToolCall({ name: "readFiles", input: { paths: ["./src/a.ts", "../x", "src/"] } }, pathOf),
    ).toEqual(["src/a.ts", "src"]);
    expect(describeToolCall({ name: "updateFile", input: { path: "src/a.ts", content: "" } }, pathOf)).toEqual([
      "src/a.ts",
    ]);
    expect(
      describeToolCall({ name: "renameFile", input: { path: "src/a.ts", newName: "b.ts" } }, pathOf),
    ).toEqual(["src/a.ts", "b.ts"]);
    const written = describeToolCall(
      { name: "writeFiles", input: { files: [{ path: "src/ui/b.tsx" }, { path: "/abs" }] } },
      pathOf,
    );
    expect(written).toEqual(["src/ui/b.tsx"]);
    expect(runWrittenPaths([{ id: "w", kind: "tool", tool: "writeFiles", targets: written, status: "done", startedAt: 0 }])).toEqual([
      "src/ui/b.tsx",
    ]);
  });

  // setEnvVar is gone, but runs recorded before then still render as "Set env <KEY>".
  it("never exposes env var values from a historical setEnvVar call", () => {
    const call = { id: "e", name: "setEnvVar", input: { key: "API_URL", value: "CANARY_VALUE_123" } };
    expect(describeToolCall(call, pathOf)).toEqual(["API_URL"]);
    const response = {
      output: [{ type: "tool_call", role: "assistant", stop_reason: "tool", tools: [{ type: "tool", ...call }] }],
      raw: "{}",
    } as Parameters<typeof stepsFromResponse>[0];
    const steps = stepsFromResponse(response, 0, 0, pathOf);
    expect(steps).toMatchObject([{ kind: "tool", tool: "setEnvVar", targets: ["API_URL"] }]);
    expect(JSON.stringify(steps)).not.toContain("CANARY_VALUE_123");
  });

  it("shows only the variable name for setEnvVarFromRef", () => {
    const call = { name: "setEnvVarFromRef", input: { name: "VITE_SUPABASE_URL", ref: "ref_0123" } };
    expect(describeToolCall(call, pathOf)).toEqual(["VITE_SUPABASE_URL"]);
  });

  it("names the loaded skill", () => {
    expect(
      describeToolCall({ name: "loadSkill", input: { name: "seo-metadata" } }, pathOf),
    ).toEqual(["seo-metadata"]);
    expect(describeToolCall({ name: "loadSkill", input: {} }, pathOf)).toEqual([]);
  });

  it("uses the tool part of namespaced MCP tools", () => {
    expect(
      describeToolCall({ name: "context7__search_docs", input: {} }, pathOf),
    ).toEqual(["search_docs"]);
  });
});

describe("toolResultError", () => {
  it("detects error strings and thrown errors", () => {
    expect(toolResultError({ data: "File updated" })).toBeUndefined();
    expect(toolResultError({ error: { message: "boom" } })).toBe("boom");
  });

  // #219: an unresolved id used to read 'File with ID "a file" not found.'
  it("resolves ids in errors to paths, and drops ids it cannot resolve", () => {
    const missing = { data: `Error: File with ID "${ID_A}" not found. Use listFiles.` };
    expect(toolResultError(missing)).toBe("Error: File not found. Use listFiles.");
    expect(toolResultError(missing, pathOf)).toBe(
      'Error: File "src/App.jsx" not found. Use listFiles.',
    );
    expect(
      toolResultError({ data: `Error: Parent folder with ID "${ID_A}" not found.` }),
    ).toBe("Error: Parent folder not found.");
  });
});

describe("sanitizeAgentText", () => {
  it("strips leaked model tokens and tool-call markup", () => {
    expect(
      sanitizeAgentText("<dots_function_call>Done<|im_end|> <tool_call>"),
    ).toBe("Done");
  });

  it("replaces document ids with paths or a neutral fallback", () => {
    expect(sanitizeAgentText(`Updated App (ID: ${ID_A}).`, pathOf)).toBe(
      "Updated App (src/App.jsx).",
    );
    expect(sanitizeAgentText(`Opened ${ID_A}`, pathOf)).toBe(
      "Opened src/App.jsx",
    );
    expect(sanitizeAgentText(`Created file ID: ${"a1".repeat(16)}.`)).toBe(
      "Created file.",
    );
  });

  it("leaves code blocks and ordinary words alone", () => {
    const code = "```\nconst id = \"" + ID_A + "\";\n```";
    expect(sanitizeAgentText(code)).toBe(code);
    expect(sanitizeAgentText("internationalization")).toBe(
      "internationalization",
    );
  });

  it("stays fast on a long run of whitespace", () => {
    const text = `a${" ".repeat(32_000)}b`;
    const start = performance.now();
    expect(sanitizeAgentText(text)).toBe(text);
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

describe("lastRunActivity", () => {
  it("is the run start when nothing has been recorded", () => {
    expect(lastRunActivity(1_000, [])).toBe(1_000);
  });

  it("is the latest step start or end", () => {
    expect(
      lastRunActivity(1_000, [
        { id: "a", kind: "tool", status: "done", startedAt: 2_000, endedAt: 5_000 },
        { id: "b", kind: "tool", status: "running", startedAt: 4_000 },
      ]),
    ).toBe(5_000);
  });
});

describe("run stall thresholds (#493)", () => {
  it("allow a long model turn before an old client calls a run stalled", () => {
    expect(STALLED_RUN_MS).toBeGreaterThanOrEqual(10 * 60_000);
  });

  it("never fail a run server-side before an old client offers a retry", () => {
    expect(LOST_RUN_MS).toBeGreaterThan(STALLED_RUN_MS);
  });

  it("count a turn start as progress through the heartbeat step", () => {
    const steps: AgentStep[] = [
      { id: "a", kind: "tool", status: "done", startedAt: 2_000, endedAt: 3_000 },
      turnHeartbeat(9_000),
    ];
    expect(steps[1].id).toBe(TURN_HEARTBEAT_ID);
    expect(lastRunActivity(1_000, steps)).toBe(9_000);
  });
});

describe("previewErrorsNote", () => {
  it("replaces the success summary when a finished run left the preview broken", () => {
    expect(previewErrorsNote("completed", 1)).toBe("preview has 1 error");
    expect(previewErrorsNote("completed", 2)).toBe("preview has 2 errors");
  });

  it("leaves running, stopped and clean runs alone", () => {
    expect(previewErrorsNote("processing", 1)).toBeNull();
    expect(previewErrorsNote("cancelled", 1)).toBeNull();
    expect(previewErrorsNote("completed", 0)).toBeNull();
  });
});

describe("fixedBuildErrors", () => {
  const check = (id: string, status: AgentStep["status"], extra: Partial<AgentStep> = {}): AgentStep => ({
    id,
    kind: "tool",
    tool: "checkBuild",
    status,
    startedAt: 0,
    ...extra,
  });
  const failed = check("build-fail", "error", { error: "Error: Build failed. Fix these errors" });
  const staticFailed = check("static-fail", "error", { error: `${STATIC_CHECKS_FAILED}:\n- src/Hero.tsx is missing` });
  const verified = check("verified", "done", { text: BUILD_VERIFIED });
  const staticPassed = check("static-pass", "done", { text: STATIC_CHECKS_PASSED });

  it("counts failed checks a later verified build resolved", () => {
    expect(fixedBuildErrors([failed, verified])).toBe(1);
    expect(fixedBuildErrors([failed, failed, verified])).toBe(2);
  });

  it("leaves failures with no verified build after them unresolved", () => {
    expect(fixedBuildErrors([failed, failed])).toBe(0);
    expect(fixedBuildErrors([failed, verified, failed])).toBe(1);
    expect(fixedBuildErrors([failed, staticPassed])).toBe(0);
  });

  it("lets any passing check resolve a static-check failure, as the finish gate does", () => {
    const edit: AgentStep = { ...staticPassed, id: "edit", tool: "createFiles", text: undefined };
    expect(fixedBuildErrors([staticFailed, edit, staticPassed])).toBe(1);
    expect(fixedBuildErrors([staticFailed, check("not-checked", "done", { text: BUILD_NOT_CHECKED })])).toBe(1);
    expect(fixedBuildErrors([staticFailed, failed, staticPassed])).toBe(1);
  });

  it("ignores running checks, checks that could not finish and other tools", () => {
    const unfinished = check("unfinished", "error", { error: `${BUILD_CHECK_UNFINISHED} (timeout).` });
    const otherTool: AgentStep = { ...failed, id: "other", tool: "updateFile" };
    expect(fixedBuildErrors([check("running", "running"), unfinished, otherTool, verified])).toBe(0);
  });
});

describe("runWrittenPaths", () => {
  const step = (tool: string, targets: string[], status: AgentStep["status"] = "done"): AgentStep => ({
    id: `${tool}:${targets.join(",")}`,
    kind: "tool",
    tool,
    targets,
    status,
    startedAt: 0,
  });

  it("collects finished writes, with a rename's new path next to the old one", () => {
    expect(
      runWrittenPaths([
        step("readFiles", ["a.ts"]),
        step("createFiles", ["src/a.ts", "src/b.ts"]),
        step("updateFile", ["src/a.ts"]),
        step("renameFile", ["src/old.ts", "new.ts"]),
        step("renameFile", ["root.ts", "top.ts"]),
        step("deleteFiles", ["lib"]),
        step("updateFile", ["failed.ts"], "error"),
      ]),
    ).toEqual(["src/a.ts", "src/b.ts", "src/old.ts", "src/new.ts", "root.ts", "top.ts", "lib"]);
  });

  it("keeps every path of a write over 20 files, so the diff is complete", () => {
    const files = Array.from({ length: 25 }, (_, i) => ({ name: `f${i}.ts`, content: "" }));
    const created = describeToolCall({ name: "createFiles", input: { parentId: ID_SRC, files } }, pathOf);
    expect(created).toHaveLength(25);
    expect(runWrittenPaths([step("createFiles", created)])).toHaveLength(25);
    // Reads stay capped; they only label the row.
    const ids = Array.from({ length: 25 }, () => ID_A);
    expect(describeToolCall({ name: "readFiles", input: { fileIds: ids } }, pathOf)).toHaveLength(20);
  });
});

// #478: a quiet live run says so instead of looking frozen.
describe("runWaitHint", () => {
  const tool = (startedAt: number, endedAt?: number): AgentStep => ({
    id: `t${startedAt}`,
    kind: "tool",
    tool: "writeFiles",
    status: endedAt === undefined ? "running" : "done",
    startedAt,
    ...(endedAt === undefined ? {} : { endedAt }),
  });

  it("says nothing in the first seconds of a run", () => {
    expect(runWaitHint({ startedAt: 0, steps: [], now: FIRST_STEP_HINT_MS - 1 })).toBeUndefined();
  });

  it("explains the wait once a run has had no step for a while", () => {
    expect(runWaitHint({ startedAt: 0, steps: [], now: FIRST_STEP_HINT_MS })).toMatch(/^Planning the work/);
  });

  it("holds the planning hint off while thinking steps keep arriving", () => {
    const thinking: AgentStep = { id: "th", kind: "thinking", status: "done", startedAt: 19_000, endedAt: 19_000 };
    expect(runWaitHint({ startedAt: 0, steps: [thinking], now: FIRST_STEP_HINT_MS })).toBeUndefined();
    expect(runWaitHint({ startedAt: 0, steps: [thinking], now: 19_000 + FIRST_STEP_HINT_MS })).toMatch(/^Planning the work/);
  });

  it("drops the planning hint once a tool step arrives, while the run keeps moving", () => {
    expect(runWaitHint({ startedAt: 0, steps: [tool(30_000)], now: 40_000 })).toBeUndefined();
  });

  it("calls a run slow after a long time without progress, step or not", () => {
    const slow = /^Taking longer than usual/;
    expect(runWaitHint({ startedAt: 0, steps: [], now: SLOW_RUN_MS })).toMatch(slow);
    expect(runWaitHint({ startedAt: 0, steps: [tool(1_000, 2_000)], now: 2_000 + SLOW_RUN_MS })).toMatch(slow);
    // The 2 minutes count from the latest progress, not from the start.
    expect(runWaitHint({ startedAt: 0, steps: [tool(1_000, 200_000)], now: 250_000 })).toBeUndefined();
  });

  it("comes before the stall, which the run row reports itself", () => {
    expect(SLOW_RUN_MS).toBeLessThan(STALLED_RUN_MS);
  });
});

describe("writtenFilePaths", () => {
  const step = (tool: string, targets: string[], status: AgentStep["status"] = "done"): AgentStep => ({
    id: `${tool}:${targets.join(",")}`,
    kind: "tool",
    tool,
    targets,
    status,
    startedAt: 0,
  });

  it("lists the files the run wrote, newest first, each once", () => {
    expect(
      writtenFilePaths([
        step("createFiles", ["src/a.tsx"]),
        step("writeFiles", ["src/b.tsx", "src/c.tsx"]),
        step("updateFile", ["src/a.tsx"]),
      ]),
    ).toEqual(["src/a.tsx", "src/c.tsx", "src/b.tsx"]);
  });

  it("counts every content-writing tool in FILE_WRITE_TOOLS, so a new one needs no change here", () => {
    expect(writtenFilePaths([step("writeFiles", ["a.ts"]), step("createFiles", ["b.ts"]), step("updateFile", ["c.ts"])])).toEqual([
      "c.ts",
      "b.ts",
      "a.ts",
    ]);
  });

  it("leaves out reads, deletes, renames and writes that are still running or failed", () => {
    expect(
      writtenFilePaths([
        step("readFiles", ["package.json"]),
        step("deleteFiles", ["src/old.tsx"]),
        step("renameFile", ["src/x.tsx", "y.tsx"]),
        step("writeFiles", ["src/pending.tsx"], "running"),
        step("writeFiles", ["src/broken.tsx"], "error"),
      ]),
    ).toEqual([]);
  });
});

it("gives a message the live steps only when it is the running reply", () => {
  const live: AgentStep[] = [{ id: "write", kind: "tool", tool: "writeFiles", status: "running", startedAt: 1 }];
  const running: { _id: string; steps?: AgentStep[] } = { _id: "m2" };
  const finished = { _id: "m1", steps: [turnHeartbeat(1)] };
  const run = { messageId: "m2", steps: live };
  expect(withLiveSteps(running, run)).toEqual({ _id: "m2", steps: live });
  expect(withLiveSteps(finished, run)).toBe(finished);
  expect(withLiveSteps(running, null)).toBe(running);
});

it("describes search patterns as labels rather than file paths (#296)", () => {
  expect(describeToolCall({ name: "searchFiles", input: { pattern: "src/component", pathGlob: "**/*.ts" } }, () => undefined)).toEqual(["src/component"]);
});

describe("stepsFromResponse", () => {
  const text = (content: string) => ({ type: "text", role: "assistant", content });
  const calls = { type: "tool_call", role: "assistant", stop_reason: "tool", tools: [{ type: "tool", id: "c1", name: "listFiles", input: {} }] };
  const steps = (output: object[], reasoning?: string) =>
    stepsFromResponse(
      { output, raw: JSON.stringify({ choices: [{ message: { reasoning } }] }) } as Parameters<typeof stepsFromResponse>[0], 3, 7, pathOf,
    );
  const call = expect.objectContaining({ id: "c1", kind: "tool", status: "running" });

  it("records a turn's words apart from its reasoning, both still as thinking steps", () => {
    expect(steps([text("I will list the files."), calls], "Hm")).toEqual([
      { id: "words-c1", kind: "thinking", words: true, text: "I will list the files.", status: "done", startedAt: 7 },
      { id: "thinking-c1", kind: "thinking", text: "Hm", status: "done", startedAt: 7 },
      call,
    ]);
    expect(steps([calls], "Hm").map(({ id }) => id)).toEqual(["thinking-c1", "c1"]);
    expect(steps([calls])).toEqual([call]);
  });

  it("cleans the words like the reply, and leaves a final turn's to the reply", () => {
    expect(steps([text(`<think>See ${ID_A}.\n\n<suggestions>\nAdd a form\n</suggestions>`), calls])[0].text).toBe("See src/App.jsx.");
    expect(steps([text("Done.")])).toEqual([]);
    expect(steps([text("Done.")], "Hm")).toMatchObject([{ id: "thinking-final-3", text: "Hm" }]);
  });

  it("keeps the two within one step's cap, words first", () => {
    const [words, thought] = steps([text("w".repeat(1_500)), calls], "r".repeat(5_000));
    expect([words.text?.length, thought.text?.length]).toEqual([1_500, 500]);
    expect(steps([text("w".repeat(3_000)), calls], "Hm")).toHaveLength(2);
  });
});
