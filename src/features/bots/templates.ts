/**
 * Ready-made bots the editor can start from. Each one asks only for what
 * `BOT_TOOLS` can do: a bot sees the project's files, not its history.
 */
import type { BotSchedule } from "./schedule";

export interface BotTemplate {
  name: string;
  /** What the picker says about it. */
  summary: string;
  instructions: string;
  /** Suggested only: the owner ticks them. */
  toolNames: string[];
  schedule: Pick<BotSchedule, "every" | "time" | "weekday">;
}

const READ = ["listFiles", "readFiles", "searchFiles"];

export const BOT_TEMPLATES: readonly BotTemplate[] = [
  {
    name: "Build check",
    summary: "Every morning, checks the app still builds and fixes what stops it.",
    instructions: `Check that the app still builds.

1. Run checkBuild.
2. If it passes, change nothing and say so in one line.
3. If it fails, find the cause and fix it with the smallest change, then run checkBuild again.

Don't add features, restyle or tidy anything else. If you can't fix it, say what is broken and where.`,
    // checkBuild comes with any tool that changes files.
    toolNames: [...READ, "editFile", "writeFiles"],
    schedule: { every: "day", time: "08:00" },
  },
  {
    name: "Unused code tidy-up",
    summary: "Every Monday, removes code that nothing uses.",
    instructions: `Remove code that nothing uses: unused imports, variables, functions and exports.

Search the whole project before you remove anything. Leave alone whatever the framework loads by name, such as pages, layouts, routes and config files. When in doubt, keep it.

Don't delete files: list the ones that look unused so I can decide. Don't change how the app behaves.

Run checkBuild when you are done and put back anything that broke it. Finish with a short list of what you removed.`,
    toolNames: [...READ, "editFile"],
    schedule: { every: "week", time: "09:00", weekday: 1 },
  },
  {
    name: "Spelling check",
    summary: "Every Wednesday, fixes spelling mistakes in the text people see.",
    instructions: `Check the text people see in the app for spelling, grammar and punctuation mistakes.

Fix only clear mistakes. Keep the meaning, the tone and the language, including British or American spelling. Don't rename anything in the code, such as variables, keys, file names or addresses.

Run checkBuild if you changed anything. Finish with a list of each fix, and any sentence you were unsure about.`,
    toolNames: [...READ, "editFile"],
    schedule: { every: "week", time: "09:00", weekday: 3 },
  },
  {
    name: "README upkeep",
    summary: "Every Friday, brings the README in line with what the app does now.",
    instructions: `Keep the README true to the project.

Read the README and compare it with the code: what the app does, its main pages, how to run it and which settings it needs. Fix what is wrong, add what is missing and remove what is gone. If there is no README, write a short one.

Change only the README. Never put keys, passwords or other secret values in it. If it is already right, change nothing and say so.`,
    toolNames: [...READ, "editFile", "writeFiles"],
    schedule: { every: "week", time: "09:00", weekday: 5 },
  },
];
