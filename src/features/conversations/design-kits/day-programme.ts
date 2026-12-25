import type { DesignKit } from "./kit";

export const dayProgramme: DesignKit = {
  look: "day programme: the first screen is the day itself, hour by hour, each thing a flat coloured block as long as it lasts, the days of the week as large words above it, what is on now stands out",
  asked: /\b(?:programme|timetable|schedule|hour by hour|opening hours)\b/gi,
  subject: /\b(?:cinema|theat(?:re|er)|church|swimming|community cent(?:re|er)|open days?|rehearsals?)\b/gi,
  site: "only",
  themes: [
    { light: ["#FFF8EC", "#FFFFFF", "#261A10", "#66543F", "#9A3412", "#FFFFFF"], dark: ["#1B1510", "#2A2119", "#FBEEDC", "#C9B59B", "#FFAE73", "#2A1206"], fields: ["#FFC76B", "#FFA98F", "#D6DB9B", "#F2C6D0"] },
    { light: ["#FBF4F2", "#FFFFFF", "#2A1518", "#6B4E51", "#A02334", "#FFFFFF"], dark: ["#1D1315", "#2D2022", "#FBE8E8", "#CCB0B1", "#FF9F9F", "#2A0A0E"], fields: ["#FFB3A6", "#FFD98A", "#CFDCB0", "#E6CFE0"] },
  ],
  fonts: { heading: ["Bricolage Grotesque", [500, 600, 700, 800]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "0.75rem",
  rules: [
    "A slim top line with the name, the theme switch and one action, then the h1: one sentence worked out from the day (Doors open at seven, bread until noon), clamp(40px,6.2vw,92px) font-bold leading-[0.95]. The first hours are seen without scrolling.",
    "Blocks are as high as they are long. A block says what one can do there, not only a title.",
    "A day with nothing on says so and names the next one. Below the day: ruled lines for prices and how to get there. No drawing, no picture, no cards beside the blocks.",
    "Vary: days or rooms as the large words, one or two columns of blocks, what a block opens.",
  ],
  sample: { about: "a swimming bath", topic: /\b(?:swim|pool|bath)/i, names: ["Early lanes"] },
  code: `// src/components/day-programme.tsx
type Slot = { from: string; to: string; title: string; text: string; href?: string };
type Day = { id: string; label: string; title: string; slots: Slot[] };
const FIELDS = ["bg-field-1", "bg-field-2", "bg-field-3", "bg-field-4"];
const minutes = (time: string) => { const [hour, minute] = time.split(":").map(Number); return hour * 60 + (minute || 0); };
export function DayProgramme({ days }: { days: Day[] }) {
  const [picked, setPicked] = useState(0);
  // Days start on Monday.
  const [now, setNow] = useState<{ day: number; at: number }>();
  useEffect(() => { const date = new Date(), day = (date.getDay() + 6) % 7; setNow({ day, at: date.getHours() * 60 + date.getMinutes() }); if (day < days.length) setPicked(day); }, [days.length]);
  const day = days[picked], next = days.find(({ slots }, index) => index > picked && slots.length) ?? days.find(({ slots }) => slots.length);
  return (
    <section className="mx-auto max-w-[1360px] px-5 pb-20 md:px-11">
      <h1 aria-live="polite" className="max-w-[16ch] pt-12 pb-9 font-display text-[clamp(40px,6.2vw,92px)] leading-[0.95] font-bold tracking-[-0.04em] text-balance md:pt-16">{day.title}</h1>
      <div role="group" aria-label="Day" className="flex flex-wrap gap-x-6 gap-y-1 border-b-2 border-foreground pb-3 md:justify-between">
        {days.map(({ id, label }, index) => <button key={id} aria-pressed={index === picked} onClick={() => setPicked(index)} className="min-h-11 font-display text-xl font-semibold text-muted-foreground hover:text-foreground aria-pressed:text-foreground aria-pressed:underline aria-pressed:decoration-4 aria-pressed:underline-offset-8 md:text-[26px]">{index === now?.day ? "Today" : label}</button>)}
      </div>
      <ol className="mt-5 grid gap-2">
        {day.slots.map(({ from, to, title, text, href }, index) => {
          const on = now?.day === picked && now.at >= minutes(from) && now.at < minutes(to);
          return (
            <li key={from + title} className="grid grid-cols-[64px_1fr] gap-3 md:grid-cols-[150px_1fr] md:gap-6">
              <time className="pt-3 font-display text-xl font-semibold tabular-nums md:text-[34px]">{from}</time>
              <div style={{ minHeight: Math.max(84, (minutes(to) - minutes(from)) * 1.1) }} className={cn("flex flex-wrap items-start gap-x-8 gap-y-2 rounded-xl p-4 text-field-foreground md:px-7 md:py-5", FIELDS[index % FIELDS.length], on && "ring-4 ring-foreground")}>
                <p className="min-w-0 flex-1 basis-60"><b className="block font-display text-2xl leading-tight font-semibold md:text-[30px]">{title}</b><span className="mt-1 block max-w-[48ch] text-lg">{text}</span></p>
                <p className="text-base font-semibold">{on ? "On now, until " : "Until "}{to}{href && <a href={href} className="ml-5 inline-flex min-h-11 items-center underline underline-offset-4">Join in</a>}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {!day.slots.length && next && <p className="py-14 text-2xl">Nothing on this day. <button onClick={() => setPicked(days.indexOf(next))} className="min-h-11 font-semibold underline underline-offset-4">See {next.label}</button></p>}
    </section>
  );
}

// src/components/top-line.tsx
export function TopLine({ name, action }: { name: string; action: { href: string; label: string } }) {
  return (
    <header className="flex items-center justify-between gap-5 bg-primary px-5 py-3 text-primary-foreground md:px-11">
      <a href="#" className="min-w-0 text-xl leading-tight font-bold text-balance">{name}</a>
      <a href={action.href} className="inline-flex min-h-11 shrink-0 items-center rounded-lg bg-primary-foreground px-5 font-semibold text-primary">{action.label}</a>
    </header>
  );
}`,
};
