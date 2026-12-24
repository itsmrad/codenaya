/** One missed day pauses a streak, two end it. */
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
