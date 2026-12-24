import type { RunChange } from "../hooks/use-checkpoints";

/** "+12 −3", or "binary" / "too large" when the file has no line counts. */
export const LineDelta = ({ change }: { change: Pick<RunChange, "binary" | "tooLarge" | "additions" | "deletions"> }) =>
  change.binary || change.tooLarge ? (
    <span className="text-muted-foreground">{change.binary ? "binary" : "too large"}</span>
  ) : (
    <span className="font-mono tabular-nums">
      <span className="text-emerald-600 dark:text-emerald-400">+{change.additions}</span>{" "}
      <span className="text-red-600 dark:text-red-400">−{change.deletions}</span>
    </span>
  );

/** Sums a run's line counts for its summary line. */
export const totalDelta = (changes: RunChange[]) =>
  changes.reduce(
    (sum, change) => ({
      additions: sum.additions + (change.additions ?? 0),
      deletions: sum.deletions + (change.deletions ?? 0),
    }),
    { additions: 0, deletions: 0 },
  );
