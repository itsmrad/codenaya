import { formatDuration } from "@/lib/format-duration";

import {
  type AgentStep,
  APP_NOT_OPENING,
  BUILD_CHECK_UNFINISHED,
  FILE_WRITE_TOOLS,
  MAX_STEP_TEXT,
  PARTIAL_STEP,
  TURN_HEARTBEAT_ID,
  closeOpenSteps,
  unfinishedLabel,
  unfinishedStep,
} from "./agent-steps";

/** One recorded step as shown, or several merged finished reads or lists. */
export interface StepLine {
  key: string;
  step: AgentStep;
  targets: string[];
}

export type RunRow =
  /** What the agent told the user between its tool calls. Never folded. */
  | { kind: "words"; key: string; text: string }
  /** Tool calls and reasoning with no words between them. Folds, but for its failed lines. */
  | { kind: "work"; key: string; lines: StepLine[]; summary: string; duration: string }
  /** A message the user added to the run, where the agent read it. Never folded. */
  | { kind: "added"; key: string }
  /** What a live run does now, null between steps. One key, so the next step updates it in place. */
  | { kind: "current"; key: "current"; line: StepLine | null };

interface ToolLabels {
  running: string;
  done: string;
  /** Consecutive finished calls collapse into one line. */
  mergeable?: boolean;
}

const TOOL_LABELS: Record<string, ToolLabels> = {
  searchFiles: { running: "Searching for", done: "Searched for" },
  readFiles: { running: "Reading", done: "Read", mergeable: true },
  listFiles: { running: "Listing files", done: "Listed files", mergeable: true },
  writeFiles: { running: "Writing", done: "Wrote" },
  createFiles: { running: "Creating", done: "Created" },
  createImage: { running: "Creating picture", done: "Created picture" },
  createFolder: { running: "Creating folder", done: "Created folder" },
  scaffoldViteApp: { running: "Scaffolding Vite app", done: "Scaffolded Vite app" },
  updateFile: { running: "Editing", done: "Edited" },
  editFile: { running: "Editing", done: "Edited" },
  renameFile: { running: "Renaming", done: "Renamed" },
  deleteFiles: { running: "Deleting", done: "Deleted" },
  scrapeUrls: { running: "Fetching", done: "Fetched" },
  // Removed tool, kept so older runs still render; their steps record the key only.
  setEnvVar: { running: "Setting env", done: "Set env" },
  setEnvVarFromRef: { running: "Setting env", done: "Set env" },
  requestEnvVar: { running: "Asking for", done: "Asked for" },
  loadSkill: { running: "Loading skill", done: "Used skill" },
  delegateTasks: { running: "Delegating", done: "Delegated" },
  askUser: { running: "Waiting for your answer", done: "Asked you" },
  startChats: { running: "Starting chats", done: "Started chats" },
  readChats: { running: "Looking at the chats", done: "Looked at the chats" },
  tellMeWhen: { running: "Setting up the wait", done: "Set up the wait" },
  reportGoal: { running: "Checking the goal", done: "Checked the goal" },
  handOff: { running: "Handing work to another bot", done: "Handed work to another bot" },
  saveNotes: { running: "Saving notes", done: "Saved notes" },
  suggestWork: { running: "Saving suggestions", done: "Saved suggestions" },
  checkBuild: { running: "Checking build", done: "Checked build" },
  trySetup: { running: "Trying the install and start commands", done: "Tried the install and start commands" },
};

const toolLabels = (tool = ""): ToolLabels => {
  if (TOOL_LABELS[tool]) return TOOL_LABELS[tool];
  if (tool.includes("__")) {
    const provider = tool.slice(0, tool.indexOf("__"));
    return { running: `Calling ${provider}`, done: `Called ${provider}` };
  }
  return { running: `Running ${tool}`, done: `Ran ${tool}` };
};

export const basename = (path: string) => path.split("/").pop() || path;

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export const lineLabel = ({ step, targets }: StepLine, live: boolean) => {
  const labels = toolLabels(step.tool);
  const unfinished = unfinishedStep(step);
  if (step.tool === "checkBuild" && !live && !unfinished && failedStep(step) && !step.error?.startsWith(BUILD_CHECK_UNFINISHED)) {
    return step.error?.startsWith(APP_NOT_OPENING) ? "The app does not open" : "The build failed";
  }
  // A passing check records what it verified ("Static checks passed").
  const verb = live
    ? labels.running
    : unfinished
      ? unfinishedLabel(unfinished, labels.running)
      : (step.tool === "checkBuild" && step.text) || labels.done;
  if (step.tool === "delegateTasks") return `${verb} ${count(targets.length, "task")}`;
  // "Read 4 files" reads better than four chips with no count.
  if (step.tool === "readFiles" && targets.length > 1) return `${verb} ${targets.length} files`;
  return verb;
};

/** Checks run a command each; nothing else the agent does is one. */
export const commandCount = (steps: AgentStep[]) => steps.filter((step) => step.tool === "checkBuild" && !unfinishedStep(step)).length;

/** A current row in one line, e.g. "Creating page.tsx…" or "Creating page.tsx and 2 more…". */
export const currentLabel = (line: StepLine | null) => {
  if (!line) return "Thinking…";
  const { step: { tool }, targets } = line;
  const label = lineLabel(line, true);
  const counted = targets.length > 1 && (tool === "readFiles" || tool === "delegateTasks");
  if (!targets.length || counted) return `${label}…`;
  return `${label} ${basename(targets[0])}${targets.length > 1 ? ` and ${targets.length - 1} more` : ""}…`;
};

/** A step that failed, and not because the run was stopped. */
export const failedStep = (step: AgentStep) =>
  step.kind === "tool" && step.status === "error" && unfinishedStep(step) !== "stopped";

const toLines = (steps: AgentStep[]) => {
  const lines: StepLine[] = [];
  for (const step of steps) {
    const previous = lines.at(-1);
    const merge =
      previous?.step.kind === step.kind &&
      (step.kind === "thinking" ||
        (previous.step.tool === step.tool &&
          toolLabels(step.tool).mergeable &&
          previous.step.status === "done" &&
          step.status === "done"));
    if (!merge) {
      lines.push({ key: step.id, step, targets: step.targets ?? [] });
      continue;
    }
    previous.targets = [...previous.targets, ...(step.targets ?? [])];
    if (step.kind === "thinking") {
      previous.step = {
        ...previous.step,
        text: [previous.step.text, step.text].filter(Boolean).join("\n\n"),
        endedAt: step.endedAt ?? previous.step.endedAt,
      };
    }
  }
  return lines;
};

/** How many files finished steps wrote, renamed or deleted. */
export const changedCount = (steps: AgentStep[]) =>
  new Set(
    steps
      .filter((step) => step.status === "done" && FILE_WRITE_TOOLS.has(step.tool ?? ""))
      .flatMap((step) => (step.tool === "renameFile" ? (step.targets ?? []).slice(0, 1) : step.targets ?? [])),
  ).size;

/** What a stretch of work came to, e.g. "Wrote 2 files, read 5 files, ran 1 command". */
const workSummary = (steps: AgentStep[]) => {
  const tools = steps.filter((step) => step.kind === "tool");
  const done = tools.filter((step) => step.status === "done");
  const changed = changedCount(tools);
  const read = new Set(done.filter((step) => step.tool === "readFiles").flatMap((step) => step.targets ?? [])).size;
  const commands = commandCount(tools);
  const moved = done.some((step) => step.tool === "renameFile" || step.tool === "deleteFiles");
  const other = done.filter((step) => step.tool !== "readFiles" && step.tool !== "checkBuild" && !FILE_WRITE_TOOLS.has(step.tool ?? "")).length;
  // Failed steps are not counted: they stay in view under the line.
  const parts = [
    changed > 0 && `${moved ? "changed" : "wrote"} ${count(changed, "file")}`,
    read > 0 && `read ${count(read, "file")}`,
    commands > 0 && `ran ${count(commands, "command")}`,
    other > 0 && count(other, changed + read + commands > 0 ? "other step" : "step"),
  ].filter(Boolean).join(", ") || (tools.length ? count(tools.length, "step") : "Thought");
  return `${parts[0].toUpperCase()}${parts.slice(1)}`;
};

const workDuration = (steps: AgentStep[]) =>
  formatDuration(Math.max(...steps.map((step) => step.endedAt ?? step.startedAt)) - Math.min(...steps.map((step) => step.startedAt)));

/**
 * A run's steps as the chat shows them, oldest first. A step its ended run left
 * open reads as stopped, or as failed when the run did.
 */
export const rows = (
  { steps: recorded, failed = false, added = [] }: {
    steps: AgentStep[];
    failed?: boolean;
    /** Oldest first; `at` is when the agent read it. */
    added?: { id: string; at: number }[];
  },
  live: boolean,
): RunRow[] => {
  // The heartbeat is bookkeeping for the stall clock, not something the agent did.
  const steps = (live ? recorded : closeOpenSteps(recorded, failed)).filter(
    (step) => step.id !== TURN_HEARTBEAT_ID && (step.kind === "tool" || step.text),
  );
  const result: RunRow[] = [];
  let work: AgentStep[] = [];
  const endWork = () => {
    // Past `MAX_MESSAGE_STEPS` each new step drops the first one, so the first row isn't keyed by it: its fold stays open.
    // shortcut: a later row's fold closes once, when it becomes the first; keep the folds in the card if that is ever seen.
    if (work.length) result.push({ kind: "work", key: `work-${result.length ? work[0].id : "first"}`, lines: toLines(work), summary: workSummary(work), duration: workDuration(work) });
    work = [];
  };
  const waiting = [...added];
  const placeAdded = (until = Infinity) => {
    while (waiting.length && waiting[0].at <= until) {
      endWork();
      result.push({ kind: "added", key: waiting.shift()!.id });
    }
  };
  for (const step of steps) {
    placeAdded(step.startedAt);
    if (step.words) {
      endWork();
      result.push({ kind: "words", key: step.id, text: wholeOrCut(step.text ?? "") });
    } else if (step.status !== "running") work.push(step);
  }
  endWork();
  placeAdded();
  if (live) {
    const running = steps.filter((step) => step.status === "running");
    const last = running.at(-1);
    result.push({
      kind: "current",
      key: "current",
      line: last
        ? { key: last.id, step: last, targets: running.flatMap((step) => (step.tool === last.tool ? step.targets ?? [] : [])) }
        : null,
    });
  }
  return result;
};

/** The rows a quiet chat keeps: no finished work, but every step that failed, each on its own. */
export const quietRows = (all: RunRow[]): RunRow[] =>
  all.flatMap((row): RunRow[] =>
    row.kind === "work"
      ? row.lines.filter((line) => failedStep(line.step)).map((line) => ({ ...row, key: line.key, lines: [line] }))
      : [row],
  );

/** What a live run is doing right now, e.g. "Creating page.tsx…". */
export const liveStepLabel = (steps: AgentStep[]) => {
  const current = rows({ steps }, true).at(-1);
  return currentLabel(current?.kind === "current" ? current.line : null);
};

/** A step keeps only the start of a very long text: say so. */
const wholeOrCut = (text: string) => (text.length >= MAX_STEP_TEXT - 1 ? `${text}…` : text);

/**
 * The text an ended run left unfinished, which stays in place as the reply it
 * was becoming, and the steps before it. Replies stored without the mark keep
 * it as a row.
 */
export const splitKeptText = (steps: AgentStep[]) => {
  const last = steps.at(-1);
  return last?.words && last.id.startsWith(PARTIAL_STEP)
    ? { steps: steps.slice(0, -1), keptText: last.text ?? "" }
    : { steps, keptText: "" };
};

/** Files a run created, edited or renamed into, in the order first written. */
export const changedFiles = (toolSteps: AgentStep[]) => [
  ...new Set(
    toolSteps
      .filter((step) => step.status === "done" && FILE_WRITE_TOOLS.has(step.tool ?? ""))
      .flatMap((step) =>
        step.tool === "deleteFiles"
          ? []
          : step.tool === "renameFile"
            ? (step.targets ?? []).slice(1)
            : (step.targets ?? []),
      ),
  ),
];
