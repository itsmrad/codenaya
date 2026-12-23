import { BUILD_VERIFIED } from "@/features/conversations/agent-steps";

/** The example run's steps, worded as the chat words them (example-run.test.ts compares the two). */
export const RUN_STEPS = [
  {
    glyph: "thinking",
    rows: [
      { at: 0.9, tool: undefined, label: "Thought", files: [] },
      { at: 1.5, tool: "scaffoldViteApp", label: "Scaffolded Vite app", files: [] },
    ],
  },
  {
    glyph: "writing",
    rows: [
      { at: 2.4, tool: "createFiles", label: "Created", files: ["src/streak.ts", "src/HabitRow.tsx"] },
      { at: 3.9, tool: "updateFile", label: "Edited", files: ["src/App.tsx", "src/App.css"] },
    ],
  },
  {
    glyph: "running",
    rows: [{ at: 4.9, tool: "checkBuild", label: BUILD_VERIFIED, files: [] }],
  },
] as const;

/** streak.ts as the window shows it: the file the preview runs. */
export const STREAK_SOURCE = `/** One missed day rests the streak. Two in a row end it. */
export const streak = (days: boolean[]) => {
  let kept = 0;
  let missed = 0;
  for (const done of [...days].reverse()) {
    missed = done ? 0 : missed + 1;
    if (missed === 2) break;
    if (done) kept += 1;
  }
  return kept;
};
`;
