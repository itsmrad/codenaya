import type { Doc } from "../../../convex/_generated/dataModel";

/** Longest "What should change?" text the dialog takes. */
export const MAX_CORRECTION_CHARS = 10_000;
// Together with MAX_CORRECTION_CHARS far under MAX_PROMPT_LENGTH, whatever the plan held.
const MAX_BRIEF_CHARS = 8_000;
const MAX_FILES_CHARS = 8_000;
const MAX_TITLE_CHARS = 200;

const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max)}\n[cut]`);

/**
 * The Build message that repeats one helper's part of a finished swarm run, or corrects it.
 * It asks the agent to stay in the part's files; nothing enforces that.
 */
export const repeatTaskMessage = (
  { title, ownedPaths, brief }: Pick<Doc<"agentTasks">, "title" | "ownedPaths" | "brief">,
  correction: string,
) => {
  const change = correction.trim().slice(0, MAX_CORRECTION_CHARS);
  return [
    `Work again on one part of this app: ${cut(title, MAX_TITLE_CHARS)}`,
    change
      ? `What should change:\n${change}`
      : "Do this part again from its original task: build what is missing and fix what is wrong.",
    `Its files:\n${cut(ownedPaths.map((path) => `- ${path}`).join("\n"), MAX_FILES_CHARS)}`,
    `Its original task${change ? " (where it differs from the change above, the change wins)" : ""}:\n${cut(brief, MAX_BRIEF_CHARS)}`,
    "Change only these files, unless the app stops building without another change. Leave the rest of the app as it is.",
  ].join("\n\n");
};
