import type { DesignKit } from "./kit";

export const plainNumbers: DesignKit = {
  look: "plain numbers: a white business page, a headline in everyday words with the one number that matters marked, won and lost as bars above and below a line, and a list of who needs something today",
  asked: /\b(?:business-?like|plain|straightforward)\b/gi,
  subject: /\b(?:revenue|sales|saas|subscri(?:bers?|ptions?)|mrr|analytics|metrics|kpis?|business|growth|churn|profits?|income|finance|investors?|e-?commerce|performance)\b/gi,
  themes: [
    { light: ["#FFFFFF", "#F5F4F0", "#131312", "#5E5C55", "#131312", "#FFFFFF"], dark: ["#0E0E0D", "#191917", "#F5F4EE", "#A5A39A", "#F5F4EE", "#131312"], fields: ["#D5F04A", "#FF7452"] },
    { light: ["#FBF8F2", "#F1ECE1", "#1C1813", "#61584C", "#1C1813", "#FBF8F2"], dark: ["#13110E", "#201C17", "#F7F1E6", "#B0A698", "#F7F1E6", "#1C1813"], fields: ["#FFD23F", "#FF8A66"] },
    { light: ["#FFFFFF", "#F8F2EF", "#1B1210", "#66564F", "#A32A2A", "#FFFFFF"], dark: ["#110D0C", "#1E1816", "#F9F0EC", "#B8A69F", "#FF8E80", "#2A0B07"], fields: ["#FFC2AE", "#F2A33A"] },
  ],
  fonts: { heading: ["Schibsted Grotesk", [400, 500, 600, 700]] },
  radius: "0.625rem",
  rules: [
    "Page: a 64px top bar with text links, no sidebar, max-w-[1320px] px-4 md:px-8, straight on the ground: hairlines, no cards or shadows.",
    "The h1 is clamp(30px,3.5vw,46px) font-semibold tracking-[-0.045em]: a sentence a neighbour understands, with the number in a mark (bg-field-1, rounded, px-1.5).",
    "Under it at most four numbers between two hairlines, each named in plain words (Left this month, not churn) with what it was before.",
    "Then minmax(0,1fr) and 400px, gap-11: the bars and one table at the left, who needs something at the right, the most urgent first with the only filled button.",
    "Vary: what is above and below the line (in and out, hired and left), the period switch, the table.",
  ],
  sample: { about: "a small company's income", topic: /\b(?:revenue|sales|saas|subscri|income|business)/i, names: [] },
  code: `// src/components/number-row.tsx
export function NumberRow({ items }: { items: { name: string; value: string; change: string; since: string }[] }) {
  return (
    <dl className="my-6 grid grid-cols-2 gap-5 border-y border-border py-4 lg:grid-cols-4">
      {items.map(({ name, value, change, since }) => <div key={name}><dt className="text-muted-foreground">{name}</dt><dd className="text-[27px] leading-tight font-semibold tracking-[-0.04em] tabular-nums">{value}</dd><dd className="text-muted-foreground"><b className="font-semibold text-foreground">{change}</b> {since}</dd></div>)}
    </dl>
  );
}

// src/components/won-lost.tsx: one scale for both sides of the line; the picked month shows its numbers
export function WonLost({ title, won, lost, months, format }: { title: string; won: string; lost: string; months: { label: string; won: number; lost: number }[]; format: (value: number) => string }) {
  const [picked, setPicked] = useState(months.length - 1);
  const up = Math.max(1, ...months.map((month) => month.won)), down = Math.max(1, ...months.map((month) => month.lost)), unit = 210 / (up + down);
  return (
    <section className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
        <h2 className="mr-auto text-lg font-semibold tracking-tight text-foreground max-sm:w-full">{title}</h2>
        <span className="flex items-center gap-2"><i aria-hidden className="size-3 rounded bg-foreground" />{won}</span><span className="flex items-center gap-2"><i aria-hidden className="size-3 rounded bg-field-2" />{lost}</span>
      </div>
      <div className="flex">
        {months.map((month, index) => {
          const on = index === picked;
          return (
            <button key={month.label} aria-pressed={on} aria-label={month.label + ": " + won + " " + format(month.won) + ", " + lost + " " + format(month.lost)} onClick={() => setPicked(index)} onMouseEnter={() => setPicked(index)}
              className="min-w-0 flex-1 rounded-xl px-[3px] py-2 text-sm font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground md:px-2">
              <span className="flex flex-col items-center justify-end border-b-2 border-border" style={{ height: up * unit + 28 }}>
                <b className="whitespace-nowrap font-semibold">{on && format(month.won)}</b><i aria-hidden className="block w-full max-w-11 rounded-md bg-foreground" style={{ height: month.won * unit }} />
              </span>
              <span className="flex flex-col items-center" style={{ height: down * unit + 28 }}>
                <i aria-hidden className="block w-full max-w-11 rounded-md bg-field-2" style={{ height: month.lost * unit }} /><b className="whitespace-nowrap font-semibold">{on && format(month.lost)}</b>
              </span>
              <span className={cn(months.length > 6 && index % 2 === 0 && "max-md:invisible")}>{month.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// src/components/needs-you.tsx
export function NeedsYou({ title, text, people, action, onAct }: { title: string; text: string; people: { id: string; name: string; reason: string; amount: string; done: boolean }[]; action: string; onAct: (id: string) => void }) {
  return (
    <section className="min-w-0">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2><p className="mb-2.5 text-muted-foreground">{text}</p>
      <ul className="divide-y divide-border border-t border-border">
        {people.map(({ id, name, reason, amount, done }, index) => (
          <li key={id} className="flex min-h-[60px] items-center gap-3.5 py-2">
            <div className="min-w-0 flex-1"><b className="font-semibold">{name}</b><p className="text-sm text-muted-foreground">{reason}</p></div><span className="tabular-nums">{amount}</span>
            {done ? <span className="font-semibold text-muted-foreground">Done</span> : <Button variant={index === 0 ? "default" : "secondary"} className="h-10 px-3.5" onClick={() => onAct(id)} aria-label={action + " " + name}>{action}</Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}`,
};
