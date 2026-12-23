/** What the bot editor holds, and what of it gets saved. */
import type { BotView } from "./components/bot-row";

export interface BotForm {
  mark: string;
  name: string;
  instructions: string;
  model: BotView["model"];
  toolNames: string[];
  skillKeys: string[];
  connectionIds: BotView["connectionIds"];
  creditsPerRun: string;
  creditsPerDay: string;
  enabled: boolean;
}

/** A new bot: no tool, skill or connection until the owner ticks it. */
export const emptyForm = (mark: string, model: BotForm["model"]): BotForm => ({
  mark,
  name: "",
  instructions: "",
  model,
  toolNames: [],
  skillKeys: [],
  connectionIds: [],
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
