import type { DesignKit } from "./kit";

export const monthPlanner: DesignKit = {
  look: "month planner: a paper wall calendar on a coloured wall, the month's name enormous beside a drawing, fat day numerals, events as bars across the days, the chosen day torn off beside it",
  asked: /\b(?:(?:wall|paper|month(?:ly)?|big|family|office|desk) (?:calendar|planner)|calendar (?:app|view|look|style|layout)|(?:like|as) an? (?:real |old |paper |kitchen )*calendar|month (?:view|grid|sheet)|bars? across (?:the )?days|whole month at once)\b/gi,
  subject: /\b(?:calendars?|(?<!(?:trip|route|travel|wedding|floor) )planners?|agenda|(?:meal|menu|garden(?:ing)?|content|holiday|leave|shift|training|sowing|harvest) (?:plan(?:ner|ning)?|calendar|months?|year)|(?:school|church|club|family) (?:dates|year)|paydays?|due dates)\b/gi,
  themes: [
    { light: ["#EFC3B8", "#FFFDFB", "#2B1416", "#63403F", "#9C1830", "#FFFFFF"], dark: ["#1E1213", "#30201F", "#FBECE8", "#D3B2AC", "#FFB3A1", "#3A0A08"], fields: ["#FF9478", "#FFD155", "#9CCBEC", "#B4D283"], dimFields: ["#CF7C67", "#CFAC4E", "#82A6BF", "#94AB70"] },
    { light: ["#BBD7E8", "#FFFFFF", "#10222E", "#3B5363", "#A3202B", "#FFFFFF"], dark: ["#0E1921", "#1D2C37", "#EAF4FA", "#A9BFCD", "#FFC45C", "#2E1C00"], fields: ["#FFCC47", "#FF9D88", "#8FD0B4", "#F3B8CF"], dimFields: ["#CDA646", "#C98171", "#77A892", "#C097A8"] },
    { light: ["#EBC75B", "#FFFCF3", "#2A1C06", "#5B4511", "#7B1E2B", "#FFFFFF"], dark: ["#1C1609", "#2E2614", "#FBF2DB", "#CFBE92", "#F2C54B", "#2B1C00"], fields: ["#F59B80", "#A3CFE0", "#F7C9A9", "#B3CC88"], dimFields: ["#C28069", "#84A6B4", "#BF9F87", "#93A673"] },
  ],
  fonts: { heading: ["Abril Fatface", [400]], text: ["Karla", [400, 500, 600, 700, 800]] },
  radius: "0.5rem",
  rules: [
    "The page is the wall, the sheet hangs on it. Above it one line: name, kinds as switches, theme switch.",
    "Vary: the drawing with the season, the kinds, what a leaf holds.",
  ],
  sample: { about: "a family's dates", topic: /\b(?:family|dates)/i, names: [] },
  code: `// src/components/dates.ts: a day is a string like 2026-10-14
const dateOf = (day: string) => new Date(day + "T12:00");
const iso = (date: Date) => date.toLocaleDateString("sv");
const addDays = (day: string, count: number) => { const date = dateOf(day); date.setDate(date.getDate() + count); return iso(date); };
const say = (day: string, parts: Intl.DateTimeFormatOptions) => dateOf(day).toLocaleDateString("en", parts);
const weekOf = (day: string) => [0, 1, 2, 3, 4, 5, 6].map((count) => addDays(day, count - ((dateOf(day).getDay() + 6) % 7)));
type Entry = { id: string; title: string; from: string; to: string; kind: number; text?: string };
const FIELDS = ["bg-field-1", "bg-field-2", "bg-field-3", "bg-field-4"];

// src/components/planner.tsx
type Plan = { entries: Entry[]; kinds: string[]; onAdd: (entry: Entry) => void; onRemove: (id: string) => void };
export function Planner({ drawing, ...plan }: Plan & { drawing: ReactNode }) {
  const [day, setDay] = useState(""), [week, setWeek] = useState(false);
  useEffect(() => setDay(iso(new Date())), []);
  if (!day) return null;
  const today = iso(new Date()), month = day.slice(0, 7), name = say(day, { month: "long" });
  const weeks = week ? [weekOf(day)] : [0, 7, 14, 21, 28, 35].map((count) => weekOf(addDays(month + "-01", count))).filter(([start]) => start.slice(0, 7) <= month);
  const row = (days: string[]) => (
    <div key={days[0]} className={cn("grid border-t border-border", week ? "md:min-h-[520px]" : "md:min-h-36")}>
      <div className="[grid-area:1/1] grid grid-cols-7">{days.map((date, index) => {
        const own = plan.entries.filter(({ from, to }) => from <= date && to >= date);
        return (
          <button key={date} aria-pressed={date === day} aria-label={say(date, { dateStyle: "full" }) + ", " + own.length} onClick={() => setDay(date)}
            className={cn("grid min-h-16 content-start gap-0.5 pt-1.5 hover:bg-secondary aria-pressed:ring-3 aria-pressed:ring-foreground aria-pressed:ring-inset max-md:justify-items-center md:px-2", index === 6 && "text-primary", !date.startsWith(month) && "text-muted-foreground")}>
            <span className={cn("grid size-10 place-items-center rounded-full font-display text-2xl md:size-12 md:text-[34px]", date === today ? "bg-primary text-primary-foreground" : "md:justify-items-start")}>{+date.slice(8)}</span>
            <span className="flex gap-0.5 md:hidden">{own.slice(0, 3).map(({ id, kind }) => <i key={id} className={cn("size-2.5 rounded-full", FIELDS[kind % 4])} />)}</span>
          </button>
        );
      })}</div>
      {/* The dense grid gives each bar a free line. */}
      <div aria-hidden className="pointer-events-none [grid-area:1/1] grid grid-flow-dense auto-rows-min grid-cols-7 gap-y-1 pt-15 pb-2 max-md:hidden">
        {plan.entries.filter(({ from, to }) => from <= days[6] && to >= days[0]).sort((a, b) => a.from.localeCompare(b.from)).map(({ id, title, from, to, kind, text }) => (
          <span key={id} style={{ gridColumn: days.filter((date) => date < from).length + 1 + " / " + (days.filter((date) => date <= to).length + 1) }}
            className={cn("mx-1 rounded-md px-2 text-[15px] leading-6 text-field-foreground", FIELDS[kind % 4], week ? "py-2" : "truncate")}>{title}{week && <span className="block font-normal">{text}</span>}</span>
        ))}
      </div>
    </div>
  );
  const button = "h-11 rounded-full px-3 hover:bg-secondary aria-pressed:bg-foreground aria-pressed:text-background";
  return (
    <main className="grid items-start gap-6 px-4 pb-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:px-8">
      <section className="@container overflow-hidden rounded-lg bg-card font-semibold">
        <div className="relative flex items-end gap-6 bg-field-1 px-5 pt-10 text-field-foreground md:h-60 md:px-8">
          <i aria-hidden className="absolute inset-x-4 top-3 border-t-12 border-dotted border-background" />
          <h1 style={{ fontSize: "min(180px," + 104 / name.length + "cqw)" }} className="font-display leading-none font-normal"><span className="block text-2xl">{day.slice(0, 4)}</span>{name}</h1>
          {/* DRAW HERE, as drawing: one thing of the season, flat, growing out of the lower edge */}
          <div aria-hidden className="h-full min-w-0 flex-1 max-md:hidden">{drawing}</div>
        </div>
        <div className="flex items-center px-2 py-3 md:gap-1 md:px-5">
          {[-1, 1].map((by) => <button key={by} aria-label={by < 0 ? "Back" : "Forward"} onClick={() => setDay(week ? addDays(day, by * 7) : addDays(month + "-16", by * 30).slice(0, 7) + "-01")} className={button}>{by < 0 ? <ArrowLeft /> : <ArrowRight />}</button>)}
          <button onClick={() => setDay(today)} className={cn(button, "mr-auto")}>Today</button>
          {["Month", "Week"].map((label, index) => <button key={label} aria-pressed={week === (index > 0)} onClick={() => setWeek(index > 0)} className={button}>{label}</button>)}
        </div>
        <div aria-hidden className="grid grid-cols-7 pb-1 max-md:text-center md:*:px-3">{weeks[0].map((date) => <span key={date}>{say(date, { weekday: "short" })}</span>)}</div>
        {weeks.map(row)}
      </section>
      <DayLeaf day={day} {...plan} />
    </main>
  );
}

// src/components/day-leaf.tsx: the button of a kind writes it in
export function DayLeaf({ day, entries, kinds, onAdd, onRemove }: Plan & { day: string }) {
  const add = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { title, days, kind } = Object.fromEntries(new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter));
    onAdd({ id: "e" + Date.now(), title: String(title), kind: Number(kind), from: day, to: addDays(day, Number(days) - 1) });
    event.currentTarget.reset();
  };
  return (
    <aside className="rounded-lg bg-card p-6">
      <h2 className="font-display text-3xl leading-none">{say(day, { weekday: "long" })}<span className="mt-1 block text-[180px] leading-[0.95]">{+day.slice(8)}</span></h2>
      <ul className="my-4 grid gap-2">{entries.filter(({ from, to }) => from <= day && to >= day).map(({ id, title, kind, text }) => (
        <li key={id} className={cn("flex items-center rounded-md py-3 pl-4 text-field-foreground", FIELDS[kind % 4])}>
          <p className="flex-1 leading-snug"><b className="block text-lg">{title}</b>{text}</p>
          <button onClick={() => onRemove(id)} aria-label={"Take off " + title} className="grid size-11 place-items-center"><X /></button>
        </li>
      ))}</ul>
      <form onSubmit={add} className="grid grid-cols-2 gap-3 font-semibold">
        <input name="title" required aria-label="New entry" placeholder="Write here" className="col-span-2 h-12 border-b-2 border-input bg-transparent text-lg placeholder:text-muted-foreground" />
        <label className="col-span-2 flex items-center justify-between">How many days<input name="days" type="number" min={1} defaultValue={1} className="h-11 w-20 rounded-md border-2 border-input bg-transparent px-3" /></label>
        {kinds.map((kind, index) => <button key={kind} name="kind" value={index} className={cn("flex h-12 items-center gap-2 rounded-md px-3 text-field-foreground", FIELDS[index % 4])}><Plus className="size-5" />{kind}</button>)}
      </form>
    </aside>
  );
}`,
};
