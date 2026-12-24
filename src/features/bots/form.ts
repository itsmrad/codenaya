/** What the bot editor holds, and what of it gets saved. */
import type { BotView } from "./components/bot-row";
import type { BotSchedule } from "./schedule";

export interface BotForm {
  mark: string;
  name: string;
  instructions: string;
  model: BotView["model"];
  toolNames: string[];
  skillKeys: string[];
  connectionIds: BotView["connectionIds"];
  handoffBotIds: NonNullable<BotView["handoffBotIds"]>;
  creditsPerRun: string;
  creditsPerDay: string;
  enabled: boolean;
}

/** A new bot: no tool, skill, connection or hand-off until the owner ticks it. */
export const emptyForm = (mark: string, model: BotForm["model"]): BotForm => ({
  mark,
  name: "",
  instructions: "",
  model,
  toolNames: [],
  skillKeys: [],
  connectionIds: [],
  handoffBotIds: [],
  creditsPerRun: "",
  creditsPerDay: "",
  enabled: true,
});

export const formOfBot = (bot: BotView, mark: string): BotForm => ({
  mark,
  name: bot.name,
  instructions: bot.instructions,
  model: bot.model,
  toolNames: bot.toolNames,
  skillKeys: bot.skillKeys,
  connectionIds: bot.connectionIds,
  handoffBotIds: bot.handoffBotIds ?? [],
  creditsPerRun: String(bot.creditsPerRun),
  creditsPerDay: String(bot.creditsPerDay),
  enabled: bot.enabled,
});

/** The fields as the server takes them. */
export const toFields = ({ model, creditsPerRun, creditsPerDay, name, instructions, ...form }: BotForm) => ({
  ...form,
  name: name.trim(),
  instructions: instructions.trim(),
  model: model.keyId ? { keyId: model.keyId, modelId: model.modelId } : { modelId: model.modelId },
  creditsPerRun: Number(creditsPerRun),
  creditsPerDay: Number(creditsPerDay),
});

/**
 * Only what differs from `before`. The server checks the picks it is sent
 * against the project, so one removed since must not block a rename.
 */
export function changedFields(before: BotForm, after: BotForm): Partial<ReturnType<typeof toFields>> {
  const old: Record<string, unknown> = toFields(before);
  return Object.fromEntries(
    Object.entries(toFields(after)).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(old[key])),
  );
}

/** The editor's schedule fields. It saves apart from the bot, with `botSchedules.set`. */
export type ScheduleForm = Required<BotSchedule> & { on: boolean };

export const scheduleFormOf = (schedule: BotView["schedule"]): ScheduleForm => ({
  on: schedule?.nextRunAt !== undefined,
  every: schedule?.every ?? "day",
  time: schedule?.time ?? "09:00",
  weekday: schedule?.weekday ?? 1,
  timeZone: schedule?.timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone,
  onlyIfChanged: schedule?.onlyIfChanged ?? false,
  suggestOnly: schedule?.suggestOnly ?? false,
});

/** The server takes a weekday for "week" only. */
export const toSchedule = ({ every, time, weekday, timeZone, onlyIfChanged, suggestOnly }: ScheduleForm): BotSchedule => ({
  every,
  time,
  timeZone,
  ...(every === "week" ? { weekday } : {}),
  ...(onlyIfChanged ? { onlyIfChanged } : {}),
  ...(suggestOnly ? { suggestOnly } : {}),
});

const scheduleArgs = (form: ScheduleForm) => ({ on: form.on, schedule: toSchedule(form) });

/** What a save has to send, or null. Off keeps the times it had, as its fields are hidden. */
export function changedSchedule(before: ScheduleForm, after: ScheduleForm) {
  const args = scheduleArgs(after.on ? after : { ...before, on: false });
  return JSON.stringify(args) === JSON.stringify(scheduleArgs(before)) ? null : args;
}
