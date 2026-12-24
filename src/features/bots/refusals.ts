import {
  MAX_BOT_DEPTH,
  MAX_PARALLEL_RUNS_PER_OWNER,
  MAX_RUNS_PER_BOT_PER_DAY,
  MAX_RUNS_PER_CHAIN,
} from "./limits";

/** Why `admitBotRun` refused a run: a code to branch on and what to tell the owner. */
export const BOT_REFUSALS = {
  bots_off: "Bots are turned off.",
  bot_disabled: "This bot is switched off.",
  schedule_off: "This bot's schedule is switched off.",
  other_project: "Bots can only hand work to bots in the same project.",
  depth_limit: `Bots can hand work on at most ${MAX_BOT_DEPTH} times in a row.`,
  chain_limit: `A chain of bots can have at most ${MAX_RUNS_PER_CHAIN} runs.`,
  chain_stopped: "This chain of bots was stopped.",
  owner_busy: `You can have at most ${MAX_PARALLEL_RUNS_PER_OWNER} bots running at once.`,
  project_busy: "This project already has a run in progress.",
  daily_runs: `This bot has already run ${MAX_RUNS_PER_BOT_PER_DAY} times today.`,
  daily_credits: "Another run could take this bot over its daily credit limit.",
} as const;

export type BotRefusal = keyof typeof BOT_REFUSALS;
