/**
 * Hard limits on bots and their runs (ADR 0017), and what a bot's fields may hold.
 *
 * Plain TS, so Convex and the UI enforce the same rules. Import by relative path
 * only: the mobile typecheck compiles convex/, where "@/" is another folder.
 */
import { BOT_MARKS } from "../../components/glyph/glyphs";
import { CREDIT_CAP_ERROR, isCreditCap } from "../billing/credits";
import { detectCredential } from "../integrations/credential-guard";

/** Bot runs that may start below the first one in a chain: depths 0, 1 and 2. */
export const MAX_BOT_DEPTH = 2;
/** Runs in one chain, the first included. */
export const MAX_RUNS_PER_CHAIN = 5;
export const MIN_PIPELINE_STAGES = 2;
export const MAX_PIPELINE_STAGES = 6;
/** Runs in one go of a pipeline, those sent back included. A person starts each, so it may be longer than a chain. */
export const MAX_RUNS_PER_PIPELINE = 12;
/** What one stage should do, in the owner's words. */
export const STAGE_INSTRUCTION_MAX_LENGTH = 1_000;
export const MAX_PIPELINES_PER_PROJECT = 5;
export const PIPELINE_RUNS_KEPT = 20;
/** What the owner may tell the bot that starts when they approve a stage or send it back. */
export const PIPELINE_NOTE_MAX_LENGTH = 500;
export const MAX_PARALLEL_RUNS_PER_OWNER = 2;
/** Per UTC day. */
export const MAX_RUNS_PER_BOT_PER_DAY = 20;
export const MAX_BOTS_PER_PROJECT = 10;
/** Failed runs in a row that switch a bot off. */
export const FAILURES_TO_DISABLE = 3;
/**
 * Input and output tokens of one run on the owner's own key, where credits say
 * nothing: about 36 average steps. The engine allows 100, whose size it doesn't limit.
 */
export const MAX_OWN_KEY_TOKENS_PER_RUN = 1_000_000;
/** An admitted run without a message after this long failed to start. */
export const RUN_START_TIMEOUT_MS = 5 * 60_000;

/**
 * Scheduled runs in a row that didn't complete and switch the schedule off, and
 * as many handed-over ones that end the hand-offs to a bot.
 */
export const MISSES_TO_STOP_SCHEDULE = 3;
/** Whether other bots may hand no more work to this one, because it didn't finish the last of it. */
export const handoffsPaused = ({ handoffMisses = 0 }: { handoffMisses?: number }) => handoffMisses >= MISSES_TO_STOP_SCHEDULE;
/**
 * A due time older than this is skipped, not started late: a morning run isn't
 * wanted at noon. Six ticks, so a short outage loses nothing, and half of the
 * shortest schedule, so a late run is never close to the next one.
 */
export const SCHEDULE_MAX_LATE_MS = 30 * 60_000;
/** Bots started per tick; the rest wait for the next one, oldest first. */
export const SCHEDULE_BATCH_SIZE = 50;
/**
 * Due bots read per tick. More than are started, so bots that are switched off
 * or too late don't take the places of those that can start. Bounded because a
 * row holds the bot's instructions, and Convex limits what one mutation reads.
 */
export const SCHEDULE_READ_SIZE = 200;

/** The most an event at a bot's web address may weigh, and how much of its text is kept and shown to the model. */
export const EVENT_MAX_BYTES = 64 * 1024;
export const EVENT_BODY_MAX_LENGTH = 16_000;
/** Per bot. The daily limits bound its runs; this bounds what is stored. */
export const EVENTS_PER_MINUTE = 10;
export const EVENTS_KEPT_PER_BOT = 20;
/** Two events without an id and with the same content are one event this long: senders repeat a call within minutes. */
export const SAME_EVENT_MS = 10 * 60_000;

export const BOT_NAME_MAX_LENGTH = 60;
export const BOT_INSTRUCTIONS_MAX_LENGTH = 8_000;
export const HANDOFF_BRIEF_MAX_LENGTH = 2_000;
/** The notes a bot keeps between its runs: one text, which every save replaces. */
export const BOT_NOTES_MAX_LENGTH = 2_000;
export const DEDUPE_KEY_MAX_LENGTH = 200;
export const RUN_ERROR_MAX_LENGTH = 500;

/** Picked like any other tool, but it writes the bot's own notes and no file. */
export const SAVE_NOTES_TOOL = "saveNotes";
/** What one look around may suggest. */
export const MAX_SUGGESTIONS = 3;
export const SUGGESTION_MAX_LENGTH = 400;
/** The newest suggestions the owner closed, which the bot is told not to repeat. */
export const CLOSED_SUGGESTIONS_KEPT = 10;

/**
 * The agent tools a bot may be given, by name: reading, searching and editing
 * the project's files, and keeping notes. Anything else is refused, so a new agent tool stays
 * out of bots until it is added here. Skills, connections and the bots it may
 * hand work to are picked separately.
 */
export const BOT_TOOLS: ReadonlySet<string> = new Set([
  "listFiles",
  "readFiles",
  "searchFiles",
  "writeFiles",
  "createFiles",
  "updateFile",
  "editFile",
  "createFolder",
  "renameFile",
  "deleteFiles",
  SAVE_NOTES_TOOL,
]);

/** Those of them that only look at the project's files: all a trial gets. */
export const READ_TOOLS: readonly string[] = ["listFiles", "readFiles", "searchFiles"];

/** What a bot's whole reply is when it changed nothing and its owner needs to know nothing. */
export const NOTHING_TO_REPORT = "Nothing to report.";
export const saysNothingToReport = (reply: string) => /^nothing to report\.?$/i.test(reply.trim());

/** Returns the first reason the pipeline is invalid, or null when it is valid. */
export function validatePipeline({ name, stages }: { name: string; stages: readonly { instruction: string }[] }): string | null {
  if (name.length < 1 || name.length > BOT_NAME_MAX_LENGTH) return `Pipeline name must be 1-${BOT_NAME_MAX_LENGTH} characters`;
  if (stages.length < MIN_PIPELINE_STAGES || stages.length > MAX_PIPELINE_STAGES) {
    return `A pipeline has ${MIN_PIPELINE_STAGES}-${MAX_PIPELINE_STAGES} stages`;
  }
  const wrong = stages.findIndex(({ instruction }) => instruction.length < 1 || instruction.length > STAGE_INSTRUCTION_MAX_LENGTH);
  if (wrong >= 0) return `Say what stage ${wrong + 1} should do, in at most ${STAGE_INSTRUCTION_MAX_LENGTH.toLocaleString("en-US")} characters`;
  if (detectCredential([name, ...stages.map(({ instruction }) => instruction)].join("\n")).detected) {
    return "A pipeline can't hold passwords or keys. Remove the secret";
  }
  return null;
}

/** Returns the first reason the bot is invalid, or null when it is valid. */
export function validateBot(bot: {
  name: string;
  mark?: string;
  instructions: string;
  toolNames: string[];
  creditsPerRun: number;
  creditsPerDay: number;
}): string | null {
  if (bot.name.length < 1 || bot.name.length > BOT_NAME_MAX_LENGTH) {
    return `Bot name must be 1-${BOT_NAME_MAX_LENGTH} characters`;
  }
  if (bot.mark !== undefined && !BOT_MARKS.some((mark) => mark === bot.mark)) {
    return "Bot mark must be one of the bot marks";
  }
  if (bot.instructions.length < 1 || bot.instructions.length > BOT_INSTRUCTIONS_MAX_LENGTH) {
    return `Bot instructions must be 1-${BOT_INSTRUCTIONS_MAX_LENGTH.toLocaleString("en-US")} characters`;
  }
  // As in the chat: both go to the model.
  if (detectCredential(`${bot.name}\n${bot.instructions}`).detected) {
    return "A bot can't hold credentials. Remove the secret and add the connection through Integrations instead";
  }
  if (bot.toolNames.some((name) => !BOT_TOOLS.has(name))) {
    return "Bots can only use the tools that read, search and edit project files or keep notes";
  }
  if (!isCreditCap(bot.creditsPerRun) || !isCreditCap(bot.creditsPerDay)) {
    return CREDIT_CAP_ERROR;
  }
  if (bot.creditsPerRun > bot.creditsPerDay) {
    return "The credit limit per run can't be higher than the limit per day";
  }
  return null;
}
