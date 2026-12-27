import type { DesignKit } from "./kit";

export const sidePanel: DesignKit = {
  look: "side panel table: one compact working table in plain black and white, a bar in each row shows how long something has waited, the picked row opens at the right with what to do next",
  asked: /\b(?:side panel|master-?detail)\b/gi,
  subject: /\b(?:crm|leads|applicants?|candidates?|recruit(?:ing|ment|ers?)|hiring|contacts|contact (?:list|manager)|prospects?|donors?|tenants?|follow-?ups?|support tickets?|admin panel|sales pipeline)\b/gi,
  themes: [
    { light: ["#FFFFFF", "#F5F5F4", "#131312", "#5E5D59", "#C22F09", "#FFFFFF"], dark: ["#121211", "#1B1B19", "#F4F3F0", "#A3A19B", "#FF7D5C", "#1B0A04"], fields: ["#FF6238", "#FFB59E", "#CFCDC8"] },
    { light: ["#FBF7EF", "#F2ECDF", "#1D170E", "#5F5646", "#1D170E", "#FFC247"], dark: ["#15120C", "#211C14", "#F6EFE0", "#AFA48F", "#FFC247", "#1D170E"], fields: ["#FFB52E", "#FFDD9C", "#D6CFC0"] },
    { light: ["#FFFFFF", "#F8F3F3", "#1A1113", "#655659", "#B0123C", "#FFFFFF"], dark: ["#120E0F", "#1E1819", "#F7F0F1", "#B0A2A4", "#FF8CA0", "#2A0510"], fields: ["#FF6F88", "#FFC3CD", "#D2CACB"] },
  ],
  fonts: { heading: ["Instrument Sans", [400, 500, 600, 700]] },
  radius: "0.625rem",
  rules: [
    "Page: h-dvh, grid-cols-1 xl:grid-cols-[minmax(0,1fr)_372px], no sidebar, no cards. The table scrolls, the headline and the panel stay. Below xl the panel comes up from the bottom when a row is pressed.",
    "The h1 is 29px font-semibold tracking-[-0.04em] and says who needs attention now, the count in text-primary. Filters under it are plain words with their number.",
    "Rows are 46px, 15px text, names in font-semibold. One column carries the point of the page as a bar and a word: field-1 too long, field-2 soon, field-3 fine. No other colour in the table.",
    "The panel: name, the next step in one sentence with the two buttons that finish it, facts as pairs, then what happened, newest first. Doing it updates the row at once.",
    "Vary: what the bar measures (days, stock, money left), the stages, two or three filters.",
  ],
  sample: { about: "customers who were not called for a while", topic: /\b(?:customers?|crm|leads|sales)\b/i, names: [] },
  code: `// src/components/stage.tsx: how far along, as a filling circle and a word; share from 0 to 1
export function Stage({ name, share }: { name: string; share: number }) {
  return (
    <span className="flex items-center gap-2">
      <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0 -rotate-90"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="2" /><circle cx="8" cy="8" r="2.5" fill="none" stroke="currentColor" strokeWidth="5" strokeDasharray={share * 15.7 + " 20"} /></svg>
      {name}
    </span>
  );
}

// src/components/people-table.tsx
export type Person = { id: string; name: string; who: string; stage: string; share: number; days: number; done: boolean; worth: string; next: string; facts: { label: string; value: string }[]; events: { text: string; when: string }[] };
const LATE = 14, SOON = 8;
export const isLate = ({ days, done }: Person) => !done && days >= LATE;
const ago = (days: number) => (days === 0 ? "Today" : days === 1 ? "1 day" : days + " days");
export function PeopleTable({ people, picked, onPick, heads }: { people: Person[]; picked: string; onPick: (id: string) => void; heads: { name: string; who: string; stage: string; days: string; worth: string } }) {
  const [down, setDown] = useState(true), most = Math.max(1, ...people.map(({ days }) => days));
  const rows = [...people].sort((a, b) => (down ? b.days - a.days : a.days - b.days));
  const cell = "border-b border-border px-3 max-md:border-0 max-md:p-0";
  return (
    <div className="-ml-3 min-h-0 flex-1 overflow-auto pr-4 md:pr-6">
      <table className="w-full max-md:block">
        <thead className="sticky top-0 z-10 bg-background text-left text-muted-foreground max-md:hidden">
          <tr className="h-[38px] [&>th]:border-b [&>th]:border-border [&>th]:px-3 [&>th]:font-medium">
            <th>{heads.name}</th><th>{heads.who}</th><th>{heads.stage}</th>
            <th aria-sort={down ? "descending" : "ascending"}><button onClick={() => setDown(!down)} className="min-h-11 hover:text-foreground">{heads.days} <span aria-hidden>{down ? "↓" : "↑"}</span></button></th>
            <th className="text-right">{heads.worth}</th>
          </tr>
        </thead>
        <tbody className="max-md:block">
          {rows.map((person) => {
            const { id, name, who, stage, share, days, done, worth } = person, late = isLate(person);
            return (
              <tr key={id} onClick={() => onPick(id)} className={cn("h-[46px] cursor-pointer whitespace-nowrap max-md:grid max-md:h-auto max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:border-b max-md:border-border max-md:py-3 max-md:pl-3", id === picked ? "md:bg-secondary" : "md:hover:bg-card")}>
                <td className={cell}><button aria-pressed={id === picked} className="block min-h-11 max-w-full truncate text-left font-semibold">{name}</button></td>
                <td className={cn(cell, "text-muted-foreground max-md:hidden")}>{who}</td>
                <td className={cell}><Stage name={stage} share={share} /></td>
                <td className={cn(cell, "max-md:col-span-2")}><span className={cn("flex w-52 items-center gap-3 max-md:w-full", late && "font-bold")}><i aria-hidden className={cn("block h-3 min-w-1.5 rounded-full", late ? "bg-field-1" : !done && days >= SOON ? "bg-field-2" : "bg-field-3")} style={{ width: (days / most) * 60 + "%" }} />{ago(days)}</span></td>
                <td className={cn(cell, "text-right tabular-nums max-md:hidden")}>{worth}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!rows.length && <p className="px-3 py-12 text-[17px] text-muted-foreground">Nobody fits. Try another word.</p>}
    </div>
  );
}

// src/components/person-panel.tsx: open only matters below xl, where it is a sheet
export function PersonPanel({ person, open, onClose, actions, onAct }: { person: Person; open: boolean; onClose: () => void; actions: [string, string]; onAct: (action: string) => void }) {
  return (
    <aside aria-label={person.name} className={cn("overflow-auto bg-card p-6 transition-transform duration-200 max-xl:fixed max-xl:inset-x-0 max-xl:bottom-0 max-xl:z-20 max-xl:max-h-[84dvh] max-xl:rounded-t-[22px] max-xl:border-t max-xl:border-border xl:border-l xl:border-border", !open && "max-xl:invisible max-xl:translate-y-full")}>
      <button onClick={onClose} aria-label="Close" className="absolute top-3.5 right-3.5 grid size-11 place-items-center xl:hidden"><X className="size-5" /></button>
      <h2 className="pr-10 text-[25px] leading-tight font-semibold tracking-[-0.035em]">{person.name}</h2><p className="text-muted-foreground">{person.who}</p>
      <div className="my-5 rounded-[14px] bg-background p-4">
        <p className="mb-3 text-[17px] leading-snug font-semibold">{person.next}</p>
        <div className="grid grid-cols-2 gap-2">{actions.map((action, index) => <Button key={action} variant={index ? "secondary" : "default"} className="h-11 rounded-[10px]" onClick={() => onAct(action)}>{action}</Button>)}</div>
      </div>
      <dl className="grid grid-cols-[104px_1fr] gap-x-2.5 gap-y-2">{person.facts.map(({ label, value }) => <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}</dl>
      <h3 className="mt-6 mb-2.5 text-base font-semibold">What happened</h3>
      <ol className="ml-1 border-l-2 border-border">
        {person.events.map(({ text, when }, index) => <li key={index} className="relative flex justify-between gap-3 pb-3.5 pl-5 last:pb-0"><i aria-hidden className={cn("absolute top-1.5 -left-[6px] size-2.5 rounded-full", index ? "bg-field-3" : "bg-field-1")} /><span className="font-medium">{text}</span><span className="shrink-0 text-muted-foreground">{when}</span></li>)}
      </ol>
    </aside>
  );
}`,
};
