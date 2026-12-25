import type { DesignKit } from "./kit";

export const ribbonRows: DesignKit = {
  look: "ribbon rows: a white page with one row per thing and a column per day, days in a row join into one thick coloured ribbon, today is an empty ring to press",
  asked: /\bstreaks?\b/gi,
  subject: /\b(?:habits?|streaks?|routines?|medications?|pills?|(?:drink(?:ing)?|more) water|water (?:reminder|tracker|intake)|meditation|rituals?|attendance|daily check-?ins?|language learning)\b/gi,
  themes: [
    { light: ["#FFFFFF", "#F3F2EE", "#141412", "#5D5B54", "#141412", "#FFFFFF"], dark: ["#0E0E0D", "#1D1D1B", "#F6F5F0", "#A8A69D", "#F6F5F0", "#141412"], fields: ["#FF6A45", "#FFD21A", "#B9E43C", "#FFA9C4", "#8FD8F0"] },
    { light: ["#FFF8EA", "#FFFFFF", "#22180C", "#66573F", "#22180C", "#FFF8EA"], dark: ["#161109", "#251D12", "#FFF4DD", "#BFAF93", "#FFF4DD", "#22180C"], fields: ["#FF8A5C", "#FFC93C", "#F7A8B8", "#A9D6C0", "#F3DDA8"] },
  ],
  fonts: { heading: ["Gabarito", [400, 500, 600, 700, 800]] },
  radius: "1rem",
  rules: [
    "Page: max-w-[1200px] px-4 md:px-8, a small name and the theme button on top, no sidebar, no cards, only 1px lines between rows.",
    "The h1 is clamp(44px,6vw,80px) font-bold leading-none tracking-[-0.045em] and counts today: how many of how many are done. Under it 22px text names what is still to do.",
    "A row is 94px: a 54px drawing and the name at 22px, seven days, the run at the right as a 30px number. Each row owns one field colour for its drawing and ribbon; the empty ring of today is border-input, to be seen on every ground.",
    "Days that have not come are small dots. A finished day can be undone by pressing it again.",
    "Vary: weeks instead of days, people as rows, a note under today's ring.",
  ],
  sample: { about: "five things to do each day", topic: /\b(?:habit|streak|routine|daily)/i, names: [] },
  code: `// src/components/row-art.tsx
// DRAW HERE: one per kind of row in this app, each 2 to 4 flat shapes in a 54 by 54 box:
// the main shape in fill="var(--row)", one detail in className="fill-foreground".
export const ART: Record<string, ReactNode> = {};

// src/components/ribbon-rows.tsx: marks holds one entry per day of the week, before the run up to the week's start
const FIELDS = ["var(--field-1)", "var(--field-2)", "var(--field-3)", "var(--field-4)", "var(--field-5)"];
type Row = { id: string; name: string; art: string; marks: boolean[]; before: number };
const runOf = ({ marks, before }: Row, today: number) => {
  let day = marks[today] ? today : today - 1, count = 0;
  while (day >= 0 && marks[day]) { count++; day--; }
  return day < 0 ? count + before : count;
};
export function RibbonRows({ rows, days, today, onToggle }: { rows: Row[]; days: string[]; today: number; onToggle: (id: string, day: number) => void }) {
  const line = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-3 md:grid-cols-[minmax(200px,1.1fr)_minmax(0,2.5fr)_120px]";
  return (
    <div>
      <div className={line}>
        <div className="col-span-2 grid grid-cols-7 text-center font-medium text-muted-foreground md:col-span-1 md:col-start-2">
          {days.map((day, index) => <span key={day} className={cn("rounded-xl py-1.5", index === today && "bg-primary text-primary-foreground")}>{index === today ? "Today" : day}</span>)}
        </div>
      </div>
      {rows.map((row, place) => {
        const { id, name, art, marks } = row, run = runOf(row, today), colour = FIELDS[place % FIELDS.length];
        return (
          <div key={id} className={cn(line, "border-t border-border py-4 first-of-type:border-0")}>
            <div className="flex min-w-0 items-center gap-4"><svg viewBox="0 0 54 54" aria-hidden="true" className="size-11 shrink-0 md:size-[54px]" style={{ ["--row" as string]: colour }}>{ART[art]}</svg><b className="text-[22px] leading-tight font-semibold tracking-tight">{name}</b></div>
            <div className="grid grid-cols-7 max-md:col-span-2 max-md:row-start-2">
              {days.map((day, index) => {
                const on = marks[index], open = on && (index ? marks[index - 1] : row.before > 0), shut = on && marks[index + 1];
                return (
                  <button key={day} disabled={index > today} aria-pressed={Boolean(on)} aria-label={name + ", " + day} onClick={() => onToggle(id, index)}
                    style={on ? { background: colour } : undefined}
                    className={cn("grid h-12 place-items-center text-field-foreground md:h-[58px]", on && !open && "rounded-l-full", on && !shut && "rounded-r-full")}>
                    {on ? <Check className="size-6" strokeWidth={3.5} /> : <span className={index === today ? "size-11 rounded-full border-3 border-input md:size-[52px]" : "size-3.5 rounded-full bg-border"} />}
                  </button>
                );
              })}
            </div>
            <p className="text-right text-muted-foreground">{run ? <><b className="text-2xl leading-none font-bold text-foreground tabular-nums md:block md:text-[30px]">{run}</b> {run === 1 ? "day" : "days"} in a row</> : "Start today"}</p>
          </div>
        );
      })}
    </div>
  );
}`,
};
