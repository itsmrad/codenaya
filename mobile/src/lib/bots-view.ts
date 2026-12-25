import type { FunctionReturnType } from "convex/server";

import type { api as generatedApi } from "../../../convex/_generated/api";

export type BotsPage = FunctionReturnType<typeof generatedApi.botViews.pageState>;
export type BotRow = FunctionReturnType<typeof generatedApi.botViews.list>["bots"][number];

/** Phone entry matches the brief: bots off means no entry at all. */
export const showBotsEntry = (page: BotsPage | undefined) => page === "on";

const RUN_WORD = { running: "Running", completed: "Completed", failed: "Failed", stopped: "Stopped" } as const;

export const botStateLabel = (bot: Pick<BotRow, "enabled">) => (bot.enabled ? "On" : "Off");

const formatInZone = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);

export function botScheduleLabel(bot: Pick<BotRow, "schedule" | "enabled">) {
  const { schedule, enabled } = bot;
  if (!schedule || (schedule.nextRunAt === undefined && !schedule.offReason)) return "No schedule";
  if (schedule.offReason) return `Schedule switched itself off: ${schedule.offReason}`;
  if (!enabled) return "Scheduled, but the bot is off, so nothing starts.";
  if (schedule.nextRunAt === undefined) return "Scheduled";
  return `Next start: ${formatInZone(schedule.nextRunAt, schedule.timeZone)} (${schedule.timeZone.replaceAll("_", " ")})`;
}

export function botLastRunLabel(bot: Pick<BotRow, "lastRun">, ago: (at: number) => string) {
  if (!bot.lastRun) return "Not run yet";
  return `${RUN_WORD[bot.lastRun.status]} · ${ago(bot.lastRun.at)}`;
}
