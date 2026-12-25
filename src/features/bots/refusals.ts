import {
  MAX_BOT_DEPTH,
  MAX_PARALLEL_RUNS_PER_OWNER,
  MAX_RUNS_PER_BOT_PER_DAY,
  MAX_RUNS_PER_CHAIN,
  MISSES_TO_STOP_SCHEDULE,
} from "./limits";

const HANDOFF_MISSES = `because ${MISSES_TO_STOP_SCHEDULE} handed-over runs in a row didn't finish.`;
/** Said on the paused bot itself, beside "Allow hand-offs again". */
export const HANDOFFS_PAUSED = `Other bots can't hand work to this one, ${HANDOFF_MISSES}`;

/** Why `admitBotRun` refused a run: a code to branch on and what to tell the owner. */
export const BOT_REFUSALS = {
  bots_off: "Bots are turned off.",
  bot_disabled: "This bot is switched off.",
  project_archived: "This project is archived. Restore it to run its bots.",
  project_importing: "This project is still being imported.",
  schedule_off: "This bot's schedule is switched off.",
  nothing_changed: "No file has changed since its last run, so it didn't start and used no credits.",
  handoff_not_allowed: "The first bot may no longer hand work to this bot.",
  // Kept on the run that asked, so it points to the other bot.
  handoff_paused: `The next bot gets no more work from other bots, ${HANDOFF_MISSES} To allow it again, press "Allow hand-offs again" on that bot.`,
  newer_message: "You sent a message in this project after the first bot started, so the next bot didn't start.",
  other_project: "Bots can only hand work to bots in the same project.",
  depth_limit: `Bots can hand work on at most ${MAX_BOT_DEPTH} times in a row.`,
  chain_limit: `A chain of bots can have at most ${MAX_RUNS_PER_CHAIN} runs.`,
  chain_stopped: "This chain of bots was stopped.",
  owner_busy: `You can have at most ${MAX_PARALLEL_RUNS_PER_OWNER} bots running at once.`,
  project_busy: "This project already has a run in progress.",
  daily_runs: `This bot has already run ${MAX_RUNS_PER_BOT_PER_DAY} times today.`,
  daily_credits: "Another run could take this bot over its daily credit limit.",
} as const;

/** Why a hand-off started nothing, when `admitBotRun` wasn't what refused it. */
export const HANDOFF_ENDS = {
  incomplete: "Nothing was handed over, because this run didn't complete.",
  stopped: "This hand-off was stopped before the next bot started.",
  deleted: "The next bot was deleted.",
  unstarted: "Codenaya couldn't start the next bot.",
} as const;

/** A start nobody pressed, on the owner's own key, while their account is on hold. */
export const ON_HOLD_REFUSAL = "This account is on hold, so its bots don't start by themselves.";

/**
 * Why a hand-off started nothing where a run by hand isn't refused for the same.
 * Any other reason (a limit, the bot, its model, key or credits, an unknown failure) can stop that too.
 */
export const HANDOFF_ONLY_REASONS: ReadonlySet<string> = new Set([
  BOT_REFUSALS.schedule_off,
  BOT_REFUSALS.nothing_changed,
  BOT_REFUSALS.handoff_not_allowed,
  BOT_REFUSALS.handoff_paused,
  BOT_REFUSALS.newer_message,
  BOT_REFUSALS.other_project,
  BOT_REFUSALS.depth_limit,
  BOT_REFUSALS.chain_limit,
  BOT_REFUSALS.chain_stopped,
  HANDOFF_ENDS.incomplete,
  HANDOFF_ENDS.stopped,
  ON_HOLD_REFUSAL,
]);

export type BotRefusal = keyof typeof BOT_REFUSALS;
