import { STYLE_THEMES } from "../design-style";
import type { DesignKit } from "./kit";

export const nightLime: DesignKit = {
  look: "night: near-black ground, one bright accent, a very large number and one wide picture of the day, plain rows under it",
  asked: /\b(?:dark (?:ui|look|design|and bold)|black and (?:green|lime)|neon|sleek|dark and (?:strong|powerful|intense)|hard-?core|bad-?ass)\b/gi,
  subject: /\b(?:gym|fitness|workouts?|training|runn(?:ing|er)|sports?|boxing|martial arts|gaming|gamers?|e-?sports|streamers?|music|podcasts?|analytics|metrics|monitor(?:ing)?|crypto|trading|stocks?|servers?|developers?|api|timers?|focus|sleep|cars?|energy)\b/gi,
  themes: [
    STYLE_THEMES["night lime"],
    { light: ["#F6F4EE", "#FFFFFF", "#161410", "#5E594E", "#161410", "#FFB52E"], dark: ["#0D0C0A", "#1A1814", "#F6F2E8", "#ABA493", "#FFB52E", "#161410"], fields: ["#FFB52E", "#FF7A59", "#8ED6C0"] },
    { light: ["#F7F3F1", "#FFFFFF", "#181312", "#635753", "#181312", "#FF9A85"], dark: ["#0E0C0C", "#1C1817", "#F8F0EE", "#B0A29E", "#FF7F66", "#1A0B08"], fields: ["#FF7F66", "#FFD34D", "#9ADCF2"] },
  ],
  modes: "dark first",
  fonts: { heading: ["Onest", [400, 500, 600, 700]] },
  radius: "1.375rem",
  rules: [
    "Page: top bar, no sidebar, max-w-[1360px] px-6 md:px-11. The h1 is 56-84px, leading-[0.95], tracking-[-0.05em], and holds the live number in a sentence.",
    "Under it one picture of the whole day at full width, straight on the ground, 260-300px high. The accent marks now and nothing else on the page except the main button.",
    "Below: two columns, grid-cols-1 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)], gap-14, as rows with hairlines on the ground. At most one coloured field (coral) for the single thing that is wrong.",
    "Vary: redraw the picture from the subject (plates on a barbell, a sound wave, a lap track, a rack of servers) and keep its logic: past solid, now in the accent, later quiet. For games the picture is a match or a season, for music a set list.",
  ],
  sample: { about: "sessions at a gym", topic: /\b(?:gym|fitness|training|class)/i, names: ["Left today", "Add a session"] },
  code: `// src/components/day-picture.tsx: one shape per hour, height is the amount
export function DayPicture({ hours, now }: { hours: { label: string; value: number }[]; now: number }) {
  const top = Math.max(1, ...hours.map(({ value }) => value));
  return (
    <figure className="my-8" aria-label={"Busiest at " + hours.reduce((a, b) => (b.value > a.value ? b : a)).label}>
      <div className="relative flex h-72 items-center gap-1 px-[4%] md:gap-1.5">
        <span aria-hidden className="absolute inset-x-0 h-3.5 rounded-full bg-muted-foreground/50" />
        {hours.map(({ label, value }, index) => (
          <div key={label} style={{ height: Math.max(16, (value / top) * 100) + "%" }}
            className={cn("relative grid min-w-0 flex-1 place-items-center rounded-xl text-sm font-bold tabular-nums md:text-base",
              index === now ? "bg-field-1 text-field-foreground" : index < now ? "bg-foreground text-background" : "bg-secondary text-foreground")}>
            <span className={index === now ? "" : "max-md:sr-only"}>{value}</span>
          </div>
        ))}
      </div>
      <figcaption className="mt-3 flex gap-1 px-[4%] text-center text-sm text-muted-foreground md:gap-1.5">
        {hours.map(({ label }, index) => <span key={label} className={cn("min-w-0 flex-1", index === now ? "font-bold text-foreground" : index % 3 || Math.abs(index - now) < 2 ? "max-md:invisible" : "")}>{index === now ? "Now" : label}</span>)}
      </figcaption>
    </figure>
  );
}

// src/components/session-list.tsx: rows on the ground, the add control is the last row
export function SessionList({ items, onBook, onAdd }: { items: { id: string; time: string; name: string; who: string; left: number }[]; onBook: (id: string) => void; onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <section className="min-w-0">
      <h2 className="text-[28px] font-bold tracking-tight">Left today</h2>
      <ul className="divide-y divide-border">
        {items.map(({ id, time, name, who, left }) => (
          <li key={id} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-4">
            <time className="w-16 text-[22px] font-bold tracking-tight tabular-nums">{time}</time>
            <div className="min-w-0 flex-1 basis-40"><h3 className="text-lg font-semibold">{name}</h3><p className="text-[15px] text-muted-foreground">{who}</p></div>
            <span className="font-semibold">{left ? left + " spots left" : "Full"}</span>
            {left > 0 && <Button variant="secondary" className="h-11 rounded-full px-5" onClick={() => onBook(id)}>Book</Button>}
          </li>
        ))}
      </ul>
      <form className="mt-4 flex gap-2 rounded-full border border-input bg-secondary p-1.5" onSubmit={(event) => { event.preventDefault(); if (name.trim()) onAdd(name.trim()); setName(""); }}>
        <input value={name} onChange={(event) => setName(event.target.value)} aria-label="Add a session" placeholder="Add a session" className="min-w-0 flex-1 rounded-full bg-transparent px-5 placeholder:text-muted-foreground" />
        <Button className="h-11 rounded-full px-6">Add</Button>
      </form>
    </section>
  );
}

// src/components/problem-field.tsx: the one thing that is wrong, only while it is
export function ProblemField({ title, note, action, onFix }: { title: string; note: string; action: string; onFix: () => void }) {
  return (
    <section className="rounded-3xl bg-field-2 p-7 text-field-foreground">
      <h2 className="text-[28px] leading-none font-bold tracking-tight">{title}</h2><p className="mt-2">{note}</p>
      <button onClick={onFix} className="mt-5 h-11 rounded-full bg-field-foreground px-5 font-semibold whitespace-nowrap text-white">{action}</button>
    </section>
  );
}`,
};
