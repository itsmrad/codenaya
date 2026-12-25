import { STYLE_THEMES } from "../design-style";
import type { DesignKit } from "./kit";

export const colourBlocks: DesignKit = {
  look: "colour blocks: light ground, very large headline, the data as one wall of flat coloured blocks sized by amount, a plain list beside it",
  asked: /\b(?:colou?rful|bold|vibrant|bright|flat colou?rs?|colou?r blocks?)\b/gi,
  subject: /\b(?:money|budget(?:ing|s)?|expenses?|spending|finance|savings?|habits?|planner|planning|tasks?|to-?dos?|projects?|kanban|goals?|study|courses?|notes?|time tracking|calendar|survey|polls?)\b/gi,
  themes: [
    STYLE_THEMES["paint box"],
    { light: ["#FFFAF2", "#F4EDE0", "#14120D", "#615A4C", "#14120D", "#FFFFFF"], dark: ["#100F0C", "#1E1C17", "#F8F3E8", "#AAA392", "#F8F3E8", "#14120D"], fields: ["#FF8FA8", "#FFB02E", "#8FD9B6", "#F6E27A", "#FF7A4D"] },
  ],
  fonts: { heading: ["Schibsted Grotesk", [400, 500, 600, 700]] },
  radius: "1.25rem",
  rules: [
    "Page: top bar, max-w-[1360px] px-5 md:px-11, no sidebar. The h1 is 48-76px, leading-[0.98], tracking-[-0.055em], in two short lines; one sentence with the key figures in bold sits at its right.",
    "Blocks: rounded-[20px], gap-2, name top left at 17px, amount bottom left at 26-72px. The largest is ink, the others one field colour each, and that colour means the same thing everywhere.",
    "Main button is an ink pill, h-11. Beside the wall: rows with hairlines and a small bar in the block's colour. Clicking a block filters the list and dims the others.",
    "Vary: change what the wall is (a week as seven columns, a shelf, a street of houses with height as amount), its proportions and which two field colours lead.",
  ],
  sample: { about: "a month of spending", topic: /\b(?:money|budget|spend|expens|financ)/i, names: [] },
  code: `// src/components/block-wall.tsx: area is the amount; the largest block takes its own column
const FIELDS = ["bg-field-1", "bg-field-2", "bg-field-3", "bg-field-4", "bg-field-5"];
type Group = { id: string; name: string; amount: number };
export function BlockWall({ groups, picked, onPick, format }: { groups: Group[]; picked: string | null; onPick: (id: string | null) => void; format: (amount: number) => string }) {
  const [first, ...rest] = [...groups].sort((a, b) => b.amount - a.amount);
  if (!first) return null;
  const middle = rest.filter((_, index) => index % 3 !== 1), last = rest.filter((_, index) => index % 3 === 1);
  const total = (list: Group[]) => list.reduce((sum, { amount }) => sum + amount, 0);
  const block = (group: Group, look: string, size: string) => (
    <button key={group.id} aria-pressed={picked === group.id} onClick={() => onPick(picked === group.id ? null : group.id)}
      style={{ flexGrow: group.amount, flexBasis: 0 }}
      className={cn("flex min-h-24 flex-col justify-between rounded-[20px] p-5 text-left transition duration-200 hover:scale-[0.985]", look, picked && picked !== group.id && "opacity-30")}>
      <span className="text-[17px] font-semibold">{group.name}</span>
      <strong className={cn("leading-none font-bold tracking-[-0.045em] tabular-nums", size)}>{format(group.amount)}</strong>
    </button>
  );
  const column = (list: Group[]) => list.length > 0 && (
    <div className="flex min-w-0 flex-col gap-2" style={{ flexGrow: Math.max(total(list), first.amount * 0.6), flexBasis: 0 }}>
      {list.map((group) => block(group, FIELDS[rest.indexOf(group) % FIELDS.length] + " text-field-foreground", "text-[clamp(26px,2.9vw,42px)]"))}
    </div>
  );
  return (
    <div className="flex min-h-[520px] gap-2 max-md:flex-col">
      {block(first, "bg-foreground text-background", "text-[clamp(40px,5vw,72px)]")}{column(middle)}{column(last)}
    </div>
  );
}

// src/components/entry-list.tsx: plain rows, no box; the add control is the last row
export function EntryList({ title, entries, onAdd }: { title: string; entries: { id: string; name: string; when: string; amount: string; field: string }[]; onAdd: (text: string) => void }) {
  const [text, setText] = useState("");
  return (
    <section>
      <h2 className="text-[22px] font-semibold tracking-tight">{title}</h2>
      <ul className="divide-y divide-border">
        {entries.map(({ id, name, when, amount, field }) => (
          <li key={id} className="flex items-center gap-4 py-3.5">
            <span aria-hidden className={cn("h-10 w-3.5 rounded-[5px]", field)} />
            <div className="min-w-0 flex-1"><p className="font-semibold">{name}</p><p className="text-sm text-muted-foreground">{when}</p></div>
            <span className="text-[17px] font-semibold tabular-nums">{amount}</span>
          </li>
        ))}
      </ul>
      <form className="mt-4 flex gap-2 rounded-full border border-input bg-secondary p-1.5" onSubmit={(event) => { event.preventDefault(); if (text.trim()) onAdd(text.trim()); setText(""); }}>
        <input value={text} onChange={(event) => setText(event.target.value)} aria-label="Add an entry" placeholder="Add an entry" className="min-w-0 flex-1 rounded-full bg-transparent px-4 placeholder:text-muted-foreground" />
        <Button className="h-11 rounded-full px-5">Add</Button>
      </form>
    </section>
  );
}`,
};
