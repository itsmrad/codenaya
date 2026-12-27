import type { Part } from "./part";
export const yearDots: Part = {
  needs: /\b(?:habits?|streaks?|(?:calendar|activity|year) heat ?maps?|contribution (?:graphs?|calendars?|grids?)|year in (?:pixels|dots|squares)|mood (?:trackers?|journals?|diary)|activity (?:calendars?|grids?)|every day of the year|whole year at a glance)\b/i,
  from: "Kibo UI 1.1.5, MIT, © 2023 — Present shadcnblocks",
  code: `// src/components/year-dots.tsx: days in order, date "2026-03-14"; format says an amount in words
// Adapted from Kibo UI contribution graph (MIT, © shadcnblocks)
const SHADES = ["bg-foreground/10", "bg-primary/35", "bg-primary/60", "bg-primary/80", "bg-primary"];
type Day = { date: string; amount: number };
const noon = (date: string) => new Date(date + "T12:00");
export function YearDots({ title, days, format }: { title: string; days: Day[]; format: (amount: number) => string }) {
  const [picked, setPicked] = useState(days.length - 1), at = Math.min(Math.max(picked, 0), days.length - 1), day = days[at];
  if (!day) return <p className="rounded-2xl bg-card p-6 text-lg">{title}: no days yet.</p>;
  const most = Math.max(1, ...days.map(({ amount }) => amount));
  const long = noon(day.date).toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long" });
  return (
    <section className="rounded-2xl bg-card p-5 md:p-8">
      <h2 className="mb-3 text-2xl font-bold">{title}</h2>
      <p className="text-5xl font-bold">{format(day.amount)}</p>
      <p className="mt-1 text-lg">{long}</p>
      <input type="range" aria-label="Day" aria-valuetext={long + ", " + format(day.amount)} max={days.length - 1} value={at} onChange={(event) => setPicked(+event.target.value)} className="my-3 h-11 w-full accent-primary" />
      <div aria-hidden className="grid grid-cols-3 gap-4 sm:grid-cols-4 md:grid-cols-6">
        {[...new Set(days.map(({ date }) => date.slice(0, 7)))].map((month) => (
          <div key={month} className="grid grid-cols-7 content-start gap-0.5">
            <b className="col-span-7">{noon(month + "-01").toLocaleDateString("en", { month: "short" })}</b>
            {days.map(({ date, amount }, index) => date.startsWith(month) && <span key={date} onPointerEnter={() => setPicked(index)} style={{ gridColumnStart: ((noon(date).getDay() + 6) % 7) + 1 }} className={cn("aspect-square rounded-sm", SHADES[Math.ceil((amount / most) * 4)], index === at && "outline-3 outline-foreground")} />)}
          </div>
        ))}
      </div>
    </section>
  );
}`,
};
