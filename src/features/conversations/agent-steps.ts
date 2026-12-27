import type { AgentResult } from "@inngest/agent-kit";
import type { Infer } from "convex/values";

import { recipeIdsIn } from "../sandbox-preview/utils/error-recipes";
import { TODO_TOOL } from "./run-todos";

import type { messageStepValidator, stuckRunValidator } from "../../../convex/schema";

/** One recorded row of an agent run (see `messageStepValidator`). */
export type AgentStep = Infer<typeof messageStepValidator>;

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
  scaffoldExpoApp: { running: "Scaffolding Expo app", done: "Scaffolded Expo app" },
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
  messageOrchestrator: { running: "Writing to the main agent", done: "Wrote to the main agent" },
  messageHelper: { running: "Writing to a helper", done: "Wrote to a helper" },
  stopHelper: { running: "Stopping a helper", done: "Stopped a helper" },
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

/** What a tool's line says while it runs and once it is done, here and on the phone. */
export const toolLabels = (tool = ""): ToolLabels => {
  if (TOOL_LABELS[tool]) return TOOL_LABELS[tool];
  if (tool.includes("__")) {
    const provider = tool.slice(0, tool.indexOf("__"));
    return { running: `Calling ${provider}`, done: `Called ${provider}` };
  }
  return { running: `Running ${tool}`, done: `Ran ${tool}` };
};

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

/** Why a run was stopped as stuck (#306, see `stuckRunValidator`). */
export type StuckRun = Infer<typeof stuckRunValidator>;

// Loop thresholds (#306), applied by `inngest/loop-detector.ts`.
export const MAX_SAME_ERROR = 3;
export const MAX_SAME_FILE_WRITES = 4;
export const MAX_SAME_SYNTAX_ERROR = 3;
/** Replies in a row with the same calls and the same results. The agent is told halfway. */
export const MAX_SAME_CALLS = 10;

/** The path of the file a stuck run looped on: recorded by path, or by id before #292. */
export const stuckFilePath = (
  { fileId, path }: StuckRun,
  pathOf?: (fileId: string) => string | undefined,
) => path ?? (fileId ? pathOf?.(fileId) : undefined);

/** What each loop looks like, for the agent's stop note and the hand-off card. */
export const STUCK_REASONS: Record<StuckRun["reason"], string> = {
  "repeated-error": `the same error came back ${MAX_SAME_ERROR} times`,
  "repeated-write": `the same file was rewritten ${MAX_SAME_FILE_WRITES} times without fixing it`,
  "repeated-syntax-error": `the same file failed to parse ${MAX_SAME_SYNTAX_ERROR} times`,
  "repeated-calls": `the same tool calls gave the same results ${MAX_SAME_CALLS} times in a row`,
};

/** The slice of an AgentKit tool call this module reads. */
export interface ToolCallInput {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

/** The fields of a project file row needed to build its path. */
export interface PathIndexFile {
  _id: string;
  name: string;
  parentId?: string;
}

/** Maps file ids to slash-joined project paths (`src/app/page.tsx`). */
export const buildPathIndex = (files: PathIndexFile[]) => {
  const byId = new Map(files.map((file) => [file._id, file]));
  const paths = new Map<string, string>();
  const pathOf = (id: string, depth = 0): string | undefined => {
    const cached = paths.get(id);
    if (cached) return cached;
    const file = byId.get(id);
    // Depth guard: a corrupt parent cycle must not hang the caller.
    if (!file || depth > 64) return undefined;
    const parent = file.parentId ? pathOf(file.parentId, depth + 1) : undefined;
    const path = parent ? `${parent}/${file.name}` : file.name;
    paths.set(id, path);
    return path;
  };
  return (id: string) => pathOf(id);
};

/** A write tool's error for a path the user locked from AI edits (#307). */
export const lockedPathMessage = (path: string) =>
  `${path} is locked by the user. Don't modify it; explain the change you'd make instead.`;

/**
 * A project-relative path without a leading "./" or trailing "/", or undefined
 * when it is absolute or has empty, "." or ".." segments (#292).
 */
export const normalizePath = (raw: string) => {
  const path = raw.trim().replace(/^\.\//, "").replace(/\/$/, "");
  if (raw.trim().startsWith("/")) return undefined;
  const segments = path.split("/");
  return segments.some((segment) => segment === "" || segment === "." || segment === "..")
    ? undefined
    : path;
};

const MAX_TARGETS = 20;
export const MAX_STEP_TEXT = 2000;
const MAX_ERROR = 200;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

const str = (value: unknown) => (typeof value === "string" ? value : "");

const joinPath = (parent: string | undefined, name: string) =>
  parent ? `${parent}/${name}` : name;

const urlLabel = (raw: string) => {
  try {
    const url = new URL(raw);
    return `${url.hostname}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return raw;
  }
};

/**
 * Human-readable targets for a tool call: file paths, URLs, env keys or
 * skill names.
 *
 * File ids are resolved through `pathOf`; ids that don't resolve are dropped,
 * so a row never shows an internal id. Env var values are never read.
 */
export const describeToolCall = (
  call: Pick<ToolCallInput, "name" | "input">,
  pathOf: (fileId: string) => string | undefined,
): string[] => {
  const { name, input } = call;
  const paths = (ids: string[]) =>
    ids.map(pathOf).filter((path): path is string => Boolean(path));
  const named = (raw: string[]) =>
    raw.map(normalizePath).filter((path): path is string => Boolean(path));

  let targets: string[];
  switch (name) {
    case "searchFiles":
      targets = str(input.pattern) ? [str(input.pattern)] : [];
      break;
    // Path inputs since #292; `fileId(s)` in calls recorded before it.
    case "readFiles":
    case "deleteFiles":
      targets = Array.isArray(input.paths) ? named(strings(input.paths)) : paths(strings(input.fileIds));
      break;
    case "updateFile":
    case "editFile":
    case "createImage":
      targets = "path" in input ? named([str(input.path)]) : paths([str(input.fileId)]);
      break;
    case "renameFile": {
      const from = "path" in input ? named([str(input.path)])[0] : pathOf(str(input.fileId));
      targets = from ? [from, str(input.newName)] : [];
      break;
    }
    case "writeFiles":
      targets = named(
        (Array.isArray(input.files) ? input.files : []).map((file) =>
          str((file as Record<string, unknown>)?.path),
        ),
      );
      break;
    case "createFiles": {
      const parent = pathOf(str(input.parentId));
      const files = Array.isArray(input.files) ? input.files : [];
      targets = files
        .map((file) => str((file as Record<string, unknown>)?.name))
        .filter(Boolean)
        .map((fileName) => joinPath(parent, fileName));
      break;
    }
    case "createFolder":
      targets = str(input.name)
        ? [joinPath(pathOf(str(input.parentId)), str(input.name))]
        : [];
      break;
    case "scrapeUrls":
      targets = strings(input.urls).map(urlLabel);
      break;
    // Removed tool; runs recorded before then still render. The key only, never the value.
    case "setEnvVar":
      targets = str(input.key) ? [str(input.key)] : [];
      break;
    // The name only; the ref is noise and the value never reaches the args.
    case "setEnvVarFromRef":
    case "requestEnvVar":
      targets = str(input.name) ? [str(input.name)] : [];
      break;
    case "loadSkill":
      targets = str(input.name) ? [str(input.name)] : [];
      break;
    // One per swarm task: the board counts them ("Delegating N tasks"); a solo call keeps its reason.
    case "delegateTasks":
      targets = (Array.isArray(input.tasks) ? input.tasks : [])
        .map((task) => str((task as Record<string, unknown>)?.title)).filter(Boolean);
      if (targets.length === 0 && str(input.solo).trim()) targets = [str(input.solo).trim().slice(0, 200)];
      break;
    default:
      // MCP tools are namespaced `provider__tool`.
      targets = name.includes("__") ? [name.slice(name.indexOf("__") + 2)] : [];
  }
  // Writes keep every path: a run's diff and revert are built from them (#225).
  return FILE_WRITE_TOOLS.has(name) ? targets : targets.slice(0, MAX_TARGETS);
};

/** Tools whose finished calls change project files ("N files changed"). */
export const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "writeFiles",
  "createFiles",
  "updateFile",
  "editFile",
  "renameFile",
  "deleteFiles",
  "createImage",
]);

/**
 * Every path a run's finished write calls named: created, edited, renamed
 * from or to, or deleted (#225). A folder path stands for everything under it.
 */
export const runWrittenPaths = (steps: AgentStep[]) => [
  ...new Set(
    steps
      .filter(
        (step) =>
          step.kind === "tool" && step.status === "done" && FILE_WRITE_TOOLS.has(step.tool ?? ""),
      )
      .flatMap(({ tool, targets = [] }) => {
        if (tool !== "renameFile" || targets.length < 2) return targets;
        // Renames record the new name only; it lands next to the old path.
        const [from, name] = targets;
        const slash = from.lastIndexOf("/");
        return [from, slash === -1 ? name : `${from.slice(0, slash)}/${name}`];
      }),
  ),
];

/**
 * The error message of an AgentKit tool result, or undefined on success.
 * Tools here report failures by returning an "Error..." string; AgentKit wraps
 * thrown errors as `{ error }`. Ids in the message resolve to paths via `pathOf`.
 */
export const toolResultError = (
  content: unknown,
  pathOf?: (id: string) => string | undefined,
): string | undefined => {
  if (!content || typeof content !== "object") return undefined;
  const { data, error } = content as { data?: unknown; error?: unknown };
  let message: string | undefined;
  if (error) {
    message =
      typeof error === "object" && error && "message" in error
        ? String((error as { message: unknown }).message)
        : String(error);
  } else if (typeof data === "string" && /^error\b/i.test(data.trim())) {
    message = data.trim();
  }
  return message ? sanitizeAgentText(message, pathOf).slice(0, MAX_ERROR) : undefined;
};

/** Errors that `closeOpenSteps` records on a step whose run ended before it finished. */
const STOPPED_STEP = "Stopped";
const INTERRUPTED_STEP = "Interrupted";

/**
 * An ended run's steps, with those still running closed as stopped, or as
 * failed when the run `failed`. The ending stores the result; the chat applies
 * it again for replies stored before that.
 */
export const closeOpenSteps = (steps: AgentStep[], failed: boolean, endedAt?: number): AgentStep[] =>
  steps.map((step) =>
    step.status === "running"
      ? {
          ...step,
          status: "error",
          error: failed ? INTERRUPTED_STEP : STOPPED_STEP,
          ...(endedAt === undefined ? {} : { endedAt }),
        }
      : step,
  );

/** How a step its run left unfinished was closed; undefined for any other step. */
export const unfinishedStep = ({ status, error }: AgentStep) =>
  status !== "error"
    ? undefined
    : error === STOPPED_STEP
      ? "stopped"
      : error === INTERRUPTED_STEP
        ? "failed"
        : undefined;

/** "Writing" as an unfinished step's label: "Stopped writing" or "Failed writing". */
export const unfinishedLabel = (state: "stopped" | "failed", running: string) =>
  `${state === "stopped" ? "Stopped" : "Failed"} ${running[0].toLowerCase()}${running.slice(1)}`;

// First line of each passing checkBuild result; the run block shows it as the row label.
export const BUILD_VERIFIED = "Build verified";
export const STATIC_CHECKS_PASSED = "Static checks passed";
export const BUILD_NOT_CHECKED = "Build not checked";
/** Starts a checkBuild result that failed for reasons outside the project's code. */
export const BUILD_CHECK_UNFINISHED = "Error: The build check could not finish";
/** Starts a checkBuild result whose in-process static checks found problems. */
export const STATIC_CHECKS_FAILED = "Error: Static checks failed";
/** Starts a checkBuild result whose build passed, but whose first page is broken. */
export const APP_NOT_OPENING = "Error: The app does not open correctly";

/**
 * The first line of a passing checkBuild result ("Build verified", "Static
 * checks passed"), which the run block shows as the row's label.
 */
export const buildCheckLabel = (content: unknown): string | undefined => {
  const data = (content as { data?: unknown } | null)?.data;
  return typeof data === "string" ? data.trim().split("\n")[0].slice(0, MAX_ERROR) || undefined : undefined;
};

/**
 * Failed checkBuild steps that a later passing check resolved. A static-check
 * failure is resolved by any passing check, as in the finish gate; an install
 * or build failure only by "Build verified". Running checks and checks that
 * could not finish don't count, and failures after the last pass stay open.
 */
export const fixedBuildErrors = (steps: AgentStep[]) => {
  let fixed = 0;
  let pendingStatic = 0;
  let pendingBuild = 0;
  for (const step of steps) {
    if (step.tool !== "checkBuild" || unfinishedStep(step) === "stopped") continue;
    if (step.status === "error" && !step.error?.startsWith(BUILD_CHECK_UNFINISHED)) {
      if (step.error?.startsWith(STATIC_CHECKS_FAILED)) pendingStatic += 1;
      else pendingBuild += 1;
    } else if (step.status === "done") {
      fixed += pendingStatic;
      pendingStatic = 0;
      if (step.text === BUILD_VERIFIED) {
        fixed += pendingBuild;
        pendingBuild = 0;
      }
    }
  }
  return fixed;
};

/** The known-error recipes a tool result's hints name (#334), for the run record. */
export const toolResultRecipeIds = (content: unknown): string[] => {
  const data = (content as { data?: unknown } | null)?.data;
  return typeof data === "string" ? recipeIdsIn(data) : [];
};

/**
 * Cap for interim "thinking" text recorded alongside tool calls. Half an emoji
 * at the cut is dropped: Convex can't store one.
 */
export const clampStepText = (text: string) =>
  text.trim().slice(0, MAX_STEP_TEXT).replace(/[\ud800-\udbff]$/, "");

// Raw special tokens and tool-call markup some models leak into text. A start
// is all of it but its end; partial-text.ts holds back text that ends in one.
export const MODEL_TOKEN_START = String.raw`<\|[^|>]{0,64}`;
const MODEL_TOKEN = new RegExp(String.raw`${MODEL_TOKEN_START}\|>`, "g");
export const TOOL_MARKUP_START = String.raw`<\/?(?:[a-z]+_)?(?:function_calls?|tool_calls?|tool_call_begin|tool_call_end|think|thinking|invoke|parameter)\b[^>]*`;
const TOOL_MARKUP = new RegExp(`${TOOL_MARKUP_START}>`, "gi");
// Convex document ids: ~32 lowercase base32 chars mixing letters and digits.
const ID_BODY = String.raw`(?=[a-z0-9]*\d)(?=[a-z0-9]*[a-z])[a-z0-9]{28,34}`;
const DOC_ID = new RegExp(String.raw`\b${ID_BODY}\b`, "g");
// The lookbehinds keep a long run of whitespace from being tried at every space.
const LABELLED_ID = new RegExp(
  String.raw`(?<!\s)\s*\(?\bid:\s*["'\x60]?(${ID_BODY})\b["'\x60]?\)?`,
  "gi",
);
// Tool errors: 'File with ID "abc…" not found.'
const WITH_ID = new RegExp(String.raw`(?<!\s)\s+with ID ["'\x60](${ID_BODY})["'\x60]`, "gi");

/** The text without leaked model tokens and tool-call markup. */
export const stripMarkup = (text: string) => text.replace(MODEL_TOKEN, "").replace(TOOL_MARKUP, "");

/** Splits a text into prose (even parts) and fenced code (odd parts). */
export const CODE_BLOCK = /(```[\s\S]*?(?:```|$))/g;

const sanitizeProse = (
  text: string,
  pathOf?: (id: string) => string | undefined,
) =>
  stripMarkup(text)
    // "(ID: abc…)" adds nothing for the reader once the path is shown.
    .replace(LABELLED_ID, (match, id: string) => {
      const path = pathOf?.(id);
      return path ? ` (${path})` : "";
    })
    // An unresolved id would read 'File with ID "a file" not found': drop it.
    .replace(WITH_ID, (match, id: string) => {
      const path = pathOf?.(id);
      return path ? ` "${path}"` : "";
    })
    .replace(DOC_ID, (id) => pathOf?.(id) ?? "a file");

/**
 * Strips leaked model tokens and internal document ids from text shown in the
 * chat. Ids resolve to file paths when `pathOf` knows them. Fenced code blocks
 * are left untouched.
 */
export const sanitizeAgentText = (
  text: string,
  pathOf?: (id: string) => string | undefined,
) =>
  text
    .split(CODE_BLOCK)
    .map((part, index) => (index % 2 ? part : sanitizeProse(part, pathOf)))
    .join("")
    .trim();

/**
 * Quiet for this long, a run reads as stopped in clients from before this rule
 * was dropped (open tabs, installed phone apps), and their next message cancels
 * it. Current clients never call a run stopped because of a clock: nothing is
 * recorded while a model thinks or an approval waits. The server's heartbeats
 * stay well under it for the old ones (#493).
 */
export const STALLED_RUN_MS = 10 * 60_000;

/**
 * A run with no recorded progress for this long is presumed lost (its worker
 * died or the backend dropped it) and is failed server-side, so a reload no
 * longer shows it as running.
 */
export const LOST_RUN_MS = 2 * STALLED_RUN_MS;

/** Starts the id of the step that keeps the text a stopped or failed run left unfinished. */
export const PARTIAL_STEP = "partial-";

/** Id of the run's one heartbeat step (#493). The run block doesn't show it. */
export const TURN_HEARTBEAT_ID = "turn-heartbeat";

/**
 * The heartbeat recorded as each model turn starts, so old clients do not
 * call a quiet run stopped. One step per run: the upsert keeps its first
 * `startedAt`, and `endedAt` carries the latest turn start.
 */
export const turnHeartbeat = (now: number): AgentStep => ({
  id: TURN_HEARTBEAT_ID,
  kind: "thinking",
  status: "done",
  startedAt: now,
  endedAt: now,
});

/** Written in place of the reply when a lost run is failed. */
export const LOST_RUN_MESSAGE =
  "The agent stopped responding before it finished, so this run was ended. Please try again.";

/** Latest sign of progress in a run: its start, or any step starting or ending. */
export const lastRunActivity = (startedAt: number, steps: AgentStep[]) =>
  Math.max(startedAt, ...steps.map((step) => step.endedAt ?? step.startedAt));

/**
 * The run block's note when a finished run left the preview with errors (#223),
 * or null when its usual summary stands.
 */
export const previewErrorsNote = (
  status: "processing" | "completed" | "cancelled",
  previewErrors: number,
) =>
  status === "completed" && previewErrors > 0
    ? `preview has ${previewErrors} ${previewErrors === 1 ? "error" : "errors"}`
    : null;

/** A live run with no step yet gets a planning hint after this long (#478). */
export const FIRST_STEP_HINT_MS = 20_000;

/** A live run with no progress for this long is called slow. */
export const SLOW_RUN_MS = 2 * 60_000;

/**
 * A short, time-based status line for a live run that has gone quiet (#478),
 * or undefined while it is making progress.
 */
export const runWaitHint = ({
  startedAt,
  steps,
  now,
}: {
  startedAt: number;
  steps: AgentStep[];
  now: number;
}) => {
  const quietFor = now - lastRunActivity(startedAt, steps);
  if (quietFor >= SLOW_RUN_MS) {
    return "Taking longer than usual. You can keep waiting, or stop it and try again.";
  }
  // From the latest progress, so a thinking step that just arrived holds it off.
  if (!steps.some((step) => step.kind === "tool") && quietFor >= FIRST_STEP_HINT_MS) {
    return "Planning the work. The first step can take a minute or two.";
  }
  return undefined;
};

/** Write tools whose targets aren't files with new content. */
const NO_CONTENT_WRITES: ReadonlySet<string> = new Set(["renameFile", "deleteFiles"]);

/**
 * Paths the run's finished steps wrote, newest first, each once (#478). Any
 * tool in FILE_WRITE_TOOLS counts, so a new write tool is listed with no change here.
 */
export const writtenFilePaths = (steps: AgentStep[]) => [
  ...new Set(
    steps
      .filter(
        (step) =>
          step.status === "done" &&
          FILE_WRITE_TOOLS.has(step.tool ?? "") &&
          !NO_CONTENT_WRITES.has(step.tool ?? ""),
      )
      .flatMap((step) => step.targets ?? [])
      .reverse(),
  ),
];

/**
 * A saved message with its live steps, when `run` is the reply being written:
 * they join the message only once the run ends. Others come back as they are.
 */
export const withLiveSteps = <M extends { _id: string; steps?: AgentStep[] }>(
  message: M,
  run: { messageId: string; steps: AgentStep[] } | null | undefined,
): M => (run?.messageId === message._id ? { ...message, steps: run.steps } : message);

/** A turn's words to the user, cleaned like the reply, whose suggestions block is never shown. */
const turnWords = (output: AgentResult["output"], pathOf?: (id: string) => string | undefined) =>
  clampStepText(sanitizeAgentText(
    output.map((m) => m.type === "text" && m.role === "assistant"
      ? typeof m.content === "string" ? m.content : m.content.map((c) => c.text).join("") : "")
      .filter(Boolean).join("\n\n").split(/<suggestions>/i, 1)[0],
    pathOf,
  ));

/** The words of a turn without tool calls that was not the run's last: the reply will not hold them. */
export const wordsSentBack = (
  { output }: Pick<AgentResult, "output">,
  turn: number,
  now: number,
  pathOf?: (id: string) => string | undefined,
): AgentStep[] => {
  const words = output.some((m) => m.type === "tool_call") ? "" : turnWords(output, pathOf);
  return words ? [{ id: `words-final-${turn}`, kind: "thinking", words: true, text: words, status: "done", startedAt: now }] : [];
};

/**
 * Pure response-to-display rows, shared by the main agent and the workers. A
 * turn with tool calls records its words to the user apart from its reasoning;
 * a final turn's words are the reply itself, so only its reasoning is recorded.
 */
export const stepsFromResponse = (
  result: Pick<AgentResult, "output" | "raw">,
  turn: number,
  now: number,
  pathOf: (id: string) => string | undefined = () => undefined,
): AgentStep[] => {
  const calls = result.output.flatMap((m) => m.type === "tool_call" ? m.tools : []);
  let reasoning = "";
  try {
    // Can echo tool markup, model tokens and document ids.
    const value: unknown = JSON.parse(result.raw ?? "{}")?.choices?.[0]?.message?.reasoning;
    if (typeof value === "string") reasoning = sanitizeAgentText(value);
  } catch { /* Providers without reasoning need no thinking row. */ }
  const thinking = { kind: "thinking" as const, status: "done" as const, startedAt: now };
  if (!calls.length) return reasoning ? [{ ...thinking, id: `thinking-final-${turn}`, text: clampStepText(reasoning) }] : [];
  const words = turnWords(result.output, pathOf);
  // The two share one step's cap, so a long run's document stays as small as before.
  const thought = clampStepText(reasoning.slice(0, MAX_STEP_TEXT - words.length));
  return [
    ...(words ? [{ ...thinking, id: `words-${calls[0].id}`, text: words, words: true as const }] : []),
    ...(thought ? [{ ...thinking, id: `thinking-${calls[0].id}`, text: thought }] : []),
    // The checklist is shown as itself, not as a step.
    ...calls.filter((call) => call.name !== TODO_TOOL).map((call) => ({ id: call.id, kind: "tool" as const, tool: call.name,
      targets: describeToolCall(call, pathOf), status: "running" as const, startedAt: now })),
  ];
};

/** Finish rows omit targets so the upsert retains the paths recorded before a delete. */
export const stepsFromToolResults = (
  results: AgentResult["toolCalls"],
  now: number,
  pathOf: (id: string) => string | undefined = () => undefined,
): AgentStep[] => results.map(({ tool, content }) => {
  const error = toolResultError(content, pathOf);
  const data = (content as { data?: unknown } | null)?.data;
  // A partial batch still wrote files, but its failures must survive in the run record.
  const partialWriteError = tool.name === "writeFiles" && typeof data === "string"
    ? data.match(/(?:^| )Failed: .+/)?.[0].trim()
    : undefined;
  const recordedError = error ?? (partialWriteError
    ? sanitizeAgentText(partialWriteError, pathOf).slice(0, MAX_ERROR)
    : undefined);
  const label = !error && tool.name === "checkBuild" ? buildCheckLabel(content) : undefined;
  const recipeIds = toolResultRecipeIds(content);
  return { id: tool.id, kind: "tool", tool: tool.name, status: error ? "error" : "done",
    ...(recordedError ? { error: recordedError } : {}), ...(label ? { text: label } : {}),
    ...(recipeIds.length ? { recipeIds } : {}), startedAt: now, endedAt: now };
});
