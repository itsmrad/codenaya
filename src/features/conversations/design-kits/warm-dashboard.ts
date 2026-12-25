import { STYLE_THEMES } from "../design-style";
import { SIDEBAR, type DesignKit } from "./kit";

export const warmDashboard: DesignKit = {
  look: "warm dashboard: warm ground, dark sidebar, one bright field with today's number, roomy rows with one action each",
  asked: /\b(?:professional|business(?:-like)?|corporate|serious|sober|(?:nothing|not)(?: too| very)? (?:flashy|fancy|loud))\b/gi,
  subject: /\b(?:dashboards?|admin|clinic|patients?|doctors?|customers?|clients?|staff|employees?|team|bookings?|appointments?|reports?|manage(?:ment|r)?|school|salon|tickets?|support)\b/gi,
  themes: [
    STYLE_THEMES.daybreak,
    { light: ["#F8F2EE", "#FFFFFF", "#241512", "#6B5751", "#A32A2A", "#FFFFFF"], dark: ["#1A1110", "#291C1A", "#FBEFEB", "#C2A8A1", "#FF8E80", "#2A0B07"], fields: ["#FFB59E", "#F2C14B", "#EAD9CF"] },
    { light: ["#F5F4F1", "#FFFFFF", "#151513", "#5E5C55", "#D63A17", "#FFFFFF"], dark: ["#0E0E0D", "#1A1A18", "#F5F4EF", "#A9A79E", "#FF7A55", "#1B0A04"], fields: ["#FFD23F", "#FF6A45", "#9ADCF2"] },
  ],
  fonts: { heading: ["Bricolage Grotesque", [400, 500, 600, 700]] },
  radius: "1.25rem",
  rules: [
    "Page: sidebar plus one grid of three columns, gap-5, p-8. Surfaces are bg-card rounded-[20px] p-6, no border, no shadow.",
    "The h1 is 36-44px and says what needs doing today. First row: the bright field with one 76px number, the ring, one set of bars. Second row: the list over two columns, the bar chart beside it.",
    "Only the most urgent row has the filled button; the others are bg-secondary.",
    "Vary: swap the ring for something from the subject (a filling glass, a shelf, a week strip), move the field to the right or make it full width, or drop the sidebar for a top bar when there are under four pages.",
  ],
  sample: { about: "a clinic's patients", topic: /\b(?:clinic|patient|doctor)/i, names: [] },
  code: `${SIDEBAR}

// src/components/today.tsx
export function TodayField({ title, count, note }: { title: string; count: number; note: string }) {
  return (
    <section className="rounded-[20px] bg-field-1 p-6 text-field-foreground">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <p className="mt-6 mb-3 text-[76px] leading-[0.95] font-semibold tracking-tighter tabular-nums">{count}</p>
      <p>{note}</p>
    </section>
  );
}

export function Ring({ percent, title, note }: { percent: number; title: string; note: string }) {
  return (
    <section className="flex items-center gap-5 rounded-[20px] bg-card p-6">
      <svg viewBox="0 0 120 120" className="size-32 shrink-0" role="img" aria-label={percent + " percent, " + title}>
        <circle cx="60" cy="60" r="50" fill="none" strokeWidth="13" className="stroke-secondary" />
        <circle cx="60" cy="60" r="50" fill="none" strokeWidth="13" strokeLinecap="round" pathLength="100" strokeDasharray={percent + " 100"} transform="rotate(-90 60 60)" className="stroke-primary" />
        <text x="60" y="69" textAnchor="middle" className="fill-foreground text-[27px] font-semibold tracking-tight">{percent}%</text>
      </svg>
      <div><h2 className="text-lg font-semibold tracking-tight">{title}</h2><p className="mt-1 text-[15px] text-muted-foreground">{note}</p></div>
    </section>
  );
}

// src/components/people-list.tsx: most urgent first
export function PeopleList({ title, people, onAct }: { title: string; people: { id: string; name: string; reason: string; action: string }[]; onAct: (id: string) => void }) {
  return (
    <section className="@container rounded-[20px] bg-card p-6 lg:col-span-2">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <ul className="mt-2 divide-y divide-border">
        {people.map(({ id, name, reason, action }, index) => (
          <li key={id} className="grid grid-cols-[44px_1fr] items-center gap-x-4 gap-y-3 py-4 @md:grid-cols-[44px_1fr_auto]">
            <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-sm font-semibold">{name.split(" ").map((part) => part[0]).join("").slice(0, 2)}</span>
            <div className="min-w-0"><h3 className="font-semibold">{name}</h3><p className="text-[15px] text-muted-foreground">{reason}</p></div>
            <Button variant={index === 0 ? "default" : "secondary"} className="h-11 w-28 rounded-xl @max-md:col-start-2" onClick={() => onAct(id)} aria-label={action + " " + name}>{action}</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

// src/components/day-bars.tsx: today in the accent, the rest quiet
export function DayBars({ days }: { days: { label: string; value: number }[] }) {
  const top = Math.max(1, ...days.map(({ value }) => value));
  return (
    <div className="flex h-72 items-end gap-3">
      {days.map(({ label, value }, index) => (
        <div key={label} className="flex h-full flex-1 flex-col justify-end text-center text-sm font-semibold tabular-nums">
          {value}
          <span className={cn("my-1.5 rounded-lg", index === days.length - 1 ? "bg-primary" : "bg-secondary")} style={{ height: (value / top) * 75 + "%" }} />
          {label}
        </div>
      ))}
    </div>
  );
}`,
};
