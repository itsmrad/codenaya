import type { Part } from "./part";
export const ringGoal: Part = {
  needs: /\b(?:(?:daily|weekly|monthly|water|steps?|calories?|protein|savings?|reading|fitness|study) (?:goals?|targets?)|goal (?:rings?|trackers?)|(?:progress|activity) rings?|donut charts?|macro (?:tracker|goals?)|calorie (?:tracker|counter)|water (?:intake|tracker)|hydration)\b/i,
  from: "Mantine 9.9.2, MIT, © 2021 Vitaly Rtishchev",
  code: `// src/components/ring-goal.tsx: up to 3 parts, one goal
// Adapted from Mantine RingProgress (MIT, © Vitaly Rtishchev)
const INKS = ["text-field-1", "text-field-2", "text-field-3"];
export function RingGoal({ title, unit, goal, parts, onChange }: { title: string; unit: string; goal: number; parts: { name: string; value: number; step: number }[]; onChange: (name: string, value: number) => void }) {
  const upTo = (end: number) => parts.slice(0, end).reduce((sum, { value }) => sum + value, 0);
  const total = upTo(3), per = 100 / Math.max(goal, total);
  return (
    <section className="grid items-center gap-8 rounded-2xl bg-card p-6 md:grid-cols-2">
      <div className="relative">
        <svg viewBox="-50 -50 100 100" className="mx-auto max-w-80 -rotate-90" fill="none" stroke="currentColor" strokeWidth="13">
          <circle r="43" opacity="0.12" />
          {parts.map(({ name, value }, i) => value > 0 && <circle key={name} r="43" pathLength={100} strokeDasharray={value * per - 0.7 + " 100"} strokeDashoffset={-upTo(i) * per} className={cn("motion-safe:transition-all", INKS[i])} />)}
        </svg>
        <p role="status" className="absolute inset-0 grid place-content-center text-center text-lg"><b className="text-6xl">{total}</b>of {goal} {unit}<b>{total < goal ? goal - total + " to go" : "Goal reached"}</b></p>
      </div>
      <div className="divide-y divide-border">
        <h2 className="pb-3 text-2xl font-bold">{title}</h2>
        {parts.map(({ name, value, step }, i) => (
          <div key={name} className="flex items-center gap-2 py-3">
            <i className={cn("size-5 rounded-full bg-current", INKS[i])} /><p className="mr-auto"><b className="block">{name}</b>{value} {unit}</p>
            {[-step, step].map((by) => <button key={by} aria-label={name + " " + by} aria-disabled={value + by < 0} onClick={() => onChange(name, Math.max(0, value + by))} className={cn("h-11 min-w-11 rounded-full px-3 font-semibold aria-disabled:opacity-40", by > 0 ? "bg-primary text-primary-foreground" : "bg-foreground/10")}>{by > 0 && "+"}{by}</button>)}
          </div>
        ))}
      </div>
    </section>
  );
}`,
};
