import {
  BUILD_CHECK_UNFINISHED,
  BUILD_VERIFIED,
  FILE_WRITE_TOOLS,
  MAX_SAME_CALLS,
  MAX_SAME_ERROR,
  MAX_SAME_FILE_WRITES,
  MAX_SAME_SYNTAX_ERROR,
  STUCK_REASONS,
  type StuckRun,
  buildCheckLabel,
  normalizePath,
  sanitizeAgentText,
  toolResultError,
} from "../agent-steps";
import { isRefusedCall, isTooEarly } from "./lib/json-args";
import { isUnknownToolResult } from "./lib/unknown-tools";
import { SYNTAX_ERRORS_NOTE } from "./tools/syntax-error";

/**
 * Stops a run going in circles (#306): the same tool error, rewrites of one
 * file that keep failing, one file that keeps failing to parse, or the same
 * calls with the same results in reply after reply. Pure; the
 * router calls it after every turn that made tool calls.
 */

/** Written when the stuck run's last turn gave no text. */
export const STUCK_FALLBACK_REPLY =
  "I got stuck going in circles on this, so I stopped early. You can restore the files, retry on another model, or diagnose the problem in Ask / Plan mode.";

/** Sent once when this run hits the error the previous run got stuck on. */
export const PREVIOUS_ERROR_HINT =
  "The previous fix attempt failed with the same error; change approach or ask the user.";

/** Sent when half of MAX_SAME_CALLS replies in a row did the same. */
export const REPEATED_CALLS_HINT =
  `Your last ${MAX_SAME_CALLS / 2} replies made the same tool calls and got the same results. Do something different, or finish with what you have.`;

/** The last turn's note, in place of the step budget note. */
export const stuckNote = ({ reason, error }: StuckRun) =>
  `You are going in circles: ${STUCK_REASONS[reason]}${error ? ` ("${error}")` : ""}. ` +
  "The run stops here: no more tool calls. In a few short lines, say what you tried, " +
  "what still fails and what the user could try next. Do not claim it is fixed.";

// AgentKit leaves a result's `tool.input` empty; the turn's tool_call output has it.
type ToolResults = {
  output: Array<{ type: string; tools?: Array<{ id: string; input?: unknown }> }>;
  toolCalls: Array<{ tool: { id: string; name: string }; content: unknown }>;
};

interface Call {
  reply: number;
  name: string;
  input: Record<string, unknown>;
  content: unknown;
}

/** Each tool call of the run with its input. */
const runCalls = (results: ToolResults[]): Call[] =>
  results.flatMap(({ output, toolCalls }, reply) => {
    const inputs = new Map(
      output.flatMap((m) => (m.type === "tool_call" ? m.tools ?? [] : [])).map((t) => [t.id, t.input]),
    );
    return toolCalls.map(({ tool, content }) => ({
      reply,
      name: tool.name,
      input: (inputs.get(tool.id) ?? {}) as Record<string, unknown>,
      content,
    }));
  });

const str = (value: unknown) => (typeof value === "string" ? value : "");
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** An error with its ids, numbers (lines, columns, counts) and case evened out. */
export const errorSignature = (error: string) =>
  sanitizeAgentText(error).toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

/** A file a write call wrote: its count key, the name its syntax note uses, and how the card opens it. */
interface WrittenFile {
  key: string;
  label: string;
  ref: { fileId?: string; path?: string };
}

const byPath = (raw: string): WrittenFile | undefined => {
  const path = normalizePath(raw);
  return path ? { key: `path:${path}`, label: path, ref: { path } } : undefined;
};

// The success result of updateFile and editFile names the file's path, however it was addressed.
const UPDATED = /^File "(.+?)" (?:updated|edited) successfully/;

/** Whether writeFiles' summary line lists `path` as created or updated (failed ones read `path (why)`). */
const wroteToPath = (summary: string, path: string) =>
  new RegExp(`(?:: |, )${escapeRegExp(path)}(?:, |\\.(?: |$))`).test(summary);

/**
 * The files a write call actually wrote. updateFile, editFile (#291) and
 * writeFiles name them by path (#292), so all count toward the same file. An
 * updateFile by id (calls
 * made before #292) counts by path too once a result has named its path, which
 * `pathOfId` keeps for the rest of the run; until then, by id. createFiles
 * counts by parent and name.
 */
const writtenFiles = ({ name, input, content }: Call, pathOfId: Map<string, string>): WrittenFile[] => {
  const files = (Array.isArray(input.files) ? input.files : []) as Array<Record<string, unknown> | null>;
  const data = str((content as { data?: unknown } | null)?.data);
  if (name === "updateFile" || name === "editFile") {
    const fileId = str(input.fileId);
    const named = UPDATED.exec(data)?.[1];
    if (fileId && named) pathOfId.set(fileId, named);
    const file = byPath(str(input.path)) ?? byPath(pathOfId.get(fileId) ?? "");
    if (file) return [file];
    return fileId ? [{ key: `id:${fileId}`, label: "", ref: { fileId } }] : [];
  }
  if (name === "writeFiles") {
    const summary = data.split("\n")[0];
    return files
      .flatMap((file) => byPath(str(file?.path)) ?? [])
      .filter(({ label }) => wroteToPath(summary, label));
  }
  if (name === "createFiles") {
    return files
      .map((file) => str(file?.name))
      .filter(Boolean)
      .map((fileName) => ({ key: `parent:${str(input.parentId)}/${fileName}`, label: fileName, ref: {} }));
  }
  return [];
};

/** These change an existing file; createFiles of an existing name fails instead. */
const REWRITE_TOOLS = new Set(["updateFile", "editFile", "writeFiles"]);

/**
 * Each file a write call's syntax note reports, with its entry. A call that
 * wrote one file has one entry: its whole note. Otherwise the note is split
 * only before a name the call wrote, so a "; " inside a message can't split one.
 */
const syntaxErrors = (content: unknown, written: WrittenFile[]): Array<[WrittenFile, string]> => {
  const data = str((content as { data?: unknown } | null)?.data);
  const at = data.indexOf(SYNTAX_ERRORS_NOTE);
  if (at === -1) return [];
  const note = data.slice(at + SYNTAX_ERRORS_NOTE.length).trim();
  const unknown = (entry: string): WrittenFile => ({ key: `note:${entry}`, label: "", ref: {} });
  if (written.length <= 1) return [[written[0] ?? unknown(note), note]];

  // Longest first: a path may contain spaces, so "x.ts y.ts 1:1" also starts with "x.ts ".
  const byLength = [...written].sort((a, b) => b.label.length - a.label.length);
  const labels = byLength.map((file) => escapeRegExp(file.label)).join("|");
  return note
    .split(new RegExp(`; (?=(?:${labels}) )`))
    .map((entry) => [byLength.find((file) => entry.startsWith(`${file.label} `)) ?? unknown(entry), entry]);
};

/** Every error a call reported: its own failure, or the syntax errors it wrote. */
const callErrors = (call: Call, pathOfId: Map<string, string>) => {
  const error = toolResultError(call.content);
  return error
    ? [error]
    : syntaxErrors(call.content, writtenFiles(call, pathOfId)).map(([, entry]) => entry);
};

/** Replies a loop is looked for in: the same error now and then in a long run is no loop. */
const LOOP_WINDOW = 40;

/** How many of the last replies in a row made the same calls and got the same results. */
const repeatedReplies = (results: ToolResults[]) => {
  const signature = (result: ToolResults) =>
    JSON.stringify(runCalls([result]).map(({ name, input, content }) => [name, input, content]));
  const last = results.at(-1);
  if (!last?.toolCalls.length) return 0;
  const repeated = signature(last);
  const different = results.findLastIndex((result) => signature(result) !== repeated);
  return results.length - 1 - different;
};

/** The first loop in the run's last replies, or null while it makes progress. */
export const detectLoop = (allResults: ToolResults[]): StuckRun | null => {
  const results = allResults.slice(-LOOP_WINDOW);
  const errors = new Map<string, number>();
  const editArrayErrors = new Map<string, number>();
  const syntax = new Map<string, number>();
  // Per file: rewrites made after a failure, and whether one followed its last write.
  // A rewrite replaces the whole file, so rewrites alone are normal for hub files.
  const writes = new Map<string, { count: number; failed: boolean }>();
  const bump = (counts: Map<string, number>, key: string) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return count;
  };
  const markFailed = () => {
    for (const write of writes.values()) write.failed = true;
  };
  const pathOfId = new Map<string, string>();

  const unknownErrors = new Set<string>();
  // Replies with a refused call since such a call last worked: per tool, and one count for all that write files.
  // Nothing ran, so refusals spread over a run are no loop.
  const refusals = new Map<string, { replies: number; reply: number }>();
  let reply = -1;
  for (const call of runCalls(results)) {
    if (reply !== call.reply) {
      reply = call.reply;
      unknownErrors.clear();
    }
    const written = writtenFiles(call, pathOfId);
    // The file an error is about, when the call wrote just one.
    const file = written.length === 1 ? written[0].ref : {};
    const editPath = call.name === "editFile" ? normalizePath(str(call.input.path)) : undefined;

    const kind = FILE_WRITE_TOOLS.has(call.name) ? "write" : call.name;
    const error = toolResultError(call.content);
    if (error) {
      // The run waits for its helpers then, and the same call works later (ADR 0027).
      if (isTooEarly(call.content)) continue;
      if (isRefusedCall(call.content)) {
        const refused = refusals.get(kind) ?? { replies: 0, reply: -1 };
        if (refused.reply !== reply) refused.replies += 1;
        refused.reply = reply;
        refusals.set(kind, refused);
        if (refused.replies >= MAX_SAME_ERROR) return { reason: "repeated-error", error, signature: errorSignature(error) };
        continue;
      }
      // A check that could not run (a sandbox timeout) says nothing about the code.
      if (call.name === "checkBuild" && error.startsWith(BUILD_CHECK_UNFINISHED)) continue;
      markFailed();
      const signature = errorSignature(error);
      if (isUnknownToolResult(call.content)) {
        if (unknownErrors.has(signature)) continue;
        unknownErrors.add(signature);
      }
      // This validation error names no file; unrelated edits must not accumulate it (#686).
      const count = editPath && error === "Error: Invalid input: expected array, received string"
        ? bump(editArrayErrors, editPath)
        : bump(errors, signature);
      if (count >= MAX_SAME_ERROR) {
        return { reason: "repeated-error", error, signature, ...file };
      }
      continue;
    }
    refusals.delete(kind);
    if (editPath) editArrayErrors.delete(editPath);
    const passed = call.name === "checkBuild" ? buildCheckLabel(call.content) : undefined;
    if (passed) {
      // Any pass ends the rewrite counts, so runs without a sandbox keep going;
      // only a real build proves the code parses and the errors are gone.
      writes.clear();
      if (passed === BUILD_VERIFIED) {
        syntax.clear();
        errors.clear();
        editArrayErrors.clear();
      }
      continue;
    }

    const notes = syntaxErrors(call.content, written);
    if (REWRITE_TOOLS.has(call.name)) {
      for (const { key, ref } of written) {
        const previous = writes.get(key);
        const count = previous ? previous.count + (previous.failed ? 1 : 0) : 1;
        writes.set(key, { count, failed: false });
        if (count >= MAX_SAME_FILE_WRITES) return { reason: "repeated-write", ...ref };
      }
    }
    if (notes.length > 0) markFailed();
    // A file written again without a syntax note was fixed.
    const broken = new Set(notes.map(([{ key }]) => key));
    for (const { key } of written) {
      if (!broken.has(key)) syntax.delete(key);
    }
    for (const [{ key, ref }, entry] of notes) {
      if (bump(syntax, key) >= MAX_SAME_SYNTAX_ERROR) {
        const shown = sanitizeAgentText(entry).slice(0, 200);
        return { reason: "repeated-syntax-error", error: shown, signature: errorSignature(entry), ...ref };
      }
    }
  }
  return repeatedReplies(results) >= MAX_SAME_CALLS ? { reason: "repeated-calls" } : null;
};

/** Whether any call in the run reported an error with this signature. */
export const repeatsError = (results: ToolResults[], signature: string) => {
  // One map for the run, in call order, as in detectLoop.
  const pathOfId = new Map<string, string>();
  return runCalls(results).some((call) =>
    callErrors(call, pathOfId).some((error) => errorSignature(error) === signature),
  );
};

/**
 * Per run: `check` after each tool turn finds a loop (kept once found) and
 * queues the one-time hint when the run repeats `previousSignature`, the error
 * the previous run got stuck on, or a hint when its replies start to repeat;
 * `takeHint` hands a turn that hint.
 */
export const createLoopGuard = (previousSignature?: string) => {
  let stuck: StuckRun | null = null;
  let hinted = false;
  let hint: string | undefined;
  return {
    get stuck() {
      return stuck;
    },
    check(results: ToolResults[]) {
      stuck ??= detectLoop(results);
      if (!hinted && previousSignature && repeatsError(results, previousSignature)) {
        hinted = true;
        hint = PREVIOUS_ERROR_HINT;
      }
      if (repeatedReplies(results) === MAX_SAME_CALLS / 2) hint = REPEATED_CALLS_HINT;
      return stuck;
    },
    takeHint() {
      const pending = hint;
      hint = undefined;
      return pending;
    },
  };
};
