import {
  type AgentStep,
  BUILD_CHECK_UNFINISHED,
  FILE_WRITE_TOOLS,
  runWrittenPaths,
  unfinishedStep,
} from "./agent-steps";
import { type RunEnding, endingOf } from "./run-ending";

/** The user's message that continues a run which ended early. */
export const CONTINUE_MESSAGE = "Continue where you stopped.";

/** What a run got done, from its recorded steps. */
export interface RunProgress {
  files: string[];
  /** Titles of the tasks handed to helpers, finished or not. */
  tasks: string[];
  /** Tools of connected services it called. */
  calls: string[];
  /** The last build check with a result; `outdated` when more was changed after it. */
  build?: { passed: boolean; result: string; outdated: boolean };
}

/**
 * What a run left to go on from, or undefined when that is nothing. Pure, so
 * the chat's card and the next run go by the same.
 */
export const runProgress = (steps: readonly AgentStep[] = []): RunProgress | undefined => {
  let worked = false;
  const tasks: string[] = [];
  const calls = new Set<string>();
  let build: RunProgress["build"];
  for (const step of steps) {
    const { kind, tool = "", targets = [], status, text = "", error = "" } = step;
    if (kind !== "tool") continue;
    // A call that the run's end cut short may have changed something too.
    const failed = status === "error" && !unfinishedStep(step);
    if (tool === "checkBuild") {
      if (status === "done") build = { passed: true, result: text, outdated: false };
      else if (failed && !error.startsWith(BUILD_CHECK_UNFINISHED)) build = { passed: false, result: error, outdated: false };
      continue;
    }
    if (failed) continue;
    if (tool.includes("__")) calls.add(tool.replace("__", ": "));
    else {
      // A single target is the reason why the work was not split.
      if (tool === "delegateTasks" && targets.length > 1) tasks.push(...targets);
      else if (!FILE_WRITE_TOOLS.has(tool) && tool !== "scaffoldViteApp" && tool !== "scaffoldExpoApp") continue;
      if (build) build.outdated = true;
    }
    worked = true;
  }
  return worked ? { files: runWrittenPaths([...steps]), tasks, calls: [...calls], build } : undefined;
};

/** Endings that leave a request half done. A build's own endings and an undone run are not among them. */
const EARLY: ReadonlySet<RunEnding> = new Set(["error", "step_limit", "cut_off", "credits", "run_limit", "key", "account", "refused"]);

/** `runProgress` of a reply whose run ended before its request was done. */
export const progressOfReply = (reply: Parameters<typeof endingOf>[0] & { steps?: AgentStep[] }) => {
  const ending = endingOf(reply);
  const early = ending ? EARLY.has(ending) : reply.status === "cancelled";
  return early ? runProgress(reply.steps) : undefined;
};

const MAX_LISTED = 40;
const list = (items: string[], max: number, separator = ", ") =>
  items.slice(0, max).join(separator) + (items.length > max ? ` and ${items.length - max} more` : "");

/** For the next run, after the reply (or what stands in for it) of a run that ended early. */
export const progressNote = ({ files, tasks, calls, build }: RunProgress) =>
  [
    "(Record of that run, which ended before the request was done. What it changed is still in the project unless the user changed it since.",
    files.length > 0 && `- Files it changed: ${list(files, MAX_LISTED)}`,
    tasks.length > 0 && `- Tasks it gave to helpers, which may not all be finished: ${list(tasks, MAX_LISTED, "; ")}`,
    calls.length > 0 && `- Connected services it called: ${list(calls, MAX_LISTED)}`,
    build &&
      `- Last build check${build.outdated ? ", before its last changes" : ""}: ${build.passed ? "passed" : "failed"}${build.result ? ` (${build.result})` : ""}`,
    "When asked to continue: look at the project first, then do only what is missing. Don't start over, and don't repeat a service call that already took effect.)",
  ]
    .filter(Boolean)
    .join("\n");

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** For the user, on the card. */
export const progressSummary = ({ files, tasks, calls, build }: RunProgress) => {
  const done = [
    files.length > 0 && `changed ${list(files, 3)}`,
    tasks.length > 0 && `gave ${count(tasks.length, "task")} to helpers`,
    calls.length > 0 && `used ${list(calls, 3)}`,
  ].filter(Boolean);
  return [
    done.length > 0 && `Done so far: ${done.join("; ")}.`,
    build && !build.outdated && `The last check of the app ${build.passed ? "passed" : "found mistakes"}.`,
  ]
    .filter(Boolean)
    .join(" ");
};
