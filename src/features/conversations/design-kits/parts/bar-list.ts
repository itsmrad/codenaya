import type { Part } from "./part";
export const barList: Part = {
  needs: /\b(?:polls?|vot(?:es?|ing)|leaderboards?|rankings?|ranked (?:lists?|bars?)|survey (?:results?|answers?)|bar (?:lists?|charts?|graphs?)|top (?:\d+|five|ten|sellers?|products?|pages?|sources?))\b/i,
  from: "Tremor Raw ca4d588, Apache-2.0, changed, © holder not filled in in its LICENSE (tremorlabs)",
  code: `// src/components/bar-list.tsx: a ranking by value; with onVote a poll, rows stay in order and show their share
// Changed from Tremor BarList (Apache-2.0, © the Tremor authors)
type Bar = { id: string; name: string; value: number };
export function BarList({ rows, format = String, onVote, chosen }: { rows: Bar[]; format?: (value: number) => string; onVote?: (id: string) => void; chosen?: string }) {
  const values = rows.map(({ value }) => value);
  const whole = (onVote ? values.reduce((a, b) => a + b, 0) : Math.max(...values)) || 1;
  const sorted = onVote ? rows : [...rows].sort((a, b) => b.value - a.value);
  if (!rows.length) return <p className="rounded-xl bg-foreground/10 p-6 text-lg">Nothing here yet.</p>;
  return (
    <ol className="grid gap-2.5">
      {sorted.map(({ id, name, value }) => {
        const share = (value / whole) * 100, mine = id === chosen, Row = onVote ? "button" : "div";
        const text = (
          <span className="flex min-h-14 items-center gap-3 px-4 py-2 text-left text-lg leading-tight font-semibold">
            {mine && <Check strokeWidth={3} className="shrink-0" />}{name}
            <span className="ml-auto text-2xl font-bold tabular-nums">{onVote ? Math.round(share) + "%" : format(value)}</span>
          </span>
        );
        // The text stands on the row and again on the bar, so it can be read on both.
        return (
          <li key={id}>
            <Row {...(onVote && { type: "button", "aria-pressed": mine, onClick: () => onVote(id) })} className="relative block w-full overflow-hidden rounded-xl bg-foreground/10 text-foreground">
              {text}
              <span aria-hidden className={cn("absolute inset-0 motion-safe:transition-all motion-safe:duration-500", mine ? "bg-primary text-primary-foreground" : "bg-field-1 text-field-foreground")} style={{ clipPath: "inset(0 " + (100 - share) + "% 0 0)" }}>{text}</span>
            </Row>
          </li>
        );
      })}
    </ol>
  );
}`,
};
