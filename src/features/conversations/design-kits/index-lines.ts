import type { DesignKit } from "./kit";

export const indexLines: DesignKit = {
  look: "ruled index: the whole content as one ruled table in big type from edge to edge, above it a sentence whose words are the filters, a picture beside the pointer, entries that unfold in place to a wide flat field",
  asked: /\b(?:(?:neo-?)?brutalis[tm]|raw (?:web|html|look|design|site|website)|anti-?design|(?:like|as) (?:an? )?(?:archive|index|catalogue|directory|spreadsheet|inventory|register)|(?:archive|index|catalogue|directory|inventory) (?:look|style|page|feel)|ruled (?:lines|cells|table|boxes)|(?:just|only) (?:boxes and )?lines|(?:big|huge|giant) (?:list|table)|(?:list|table|index) of (?:all )?(?:my|our) (?:projects|works?|jobs|buildings|things))\b/gi,
  subject: /\b(?:archives?|inventor(?:y|ies)|catalogues?|director(?:y|ies)|registers?|collections? of|architects?|architecture|project lists?|museum collections?|bibliograph(?:y|ies)|discograph(?:y|ies)|filmograph(?:y|ies)|back catalogue)\b/gi,
  site: true,
  themes: [
    { light: ["#D8DAD5", "#E7E9E4", "#0E0F0D", "#474A44", "#0E0F0D", "#FFFFFF"], dark: ["#111210", "#1F211E", "#EFF1EC", "#AEB2A9", "#F4EE3E", "#111210"], fields: ["#F4EE3E", "#FF8A5E"] },
    { light: ["#FFFFFF", "#F2F2F0", "#0C0C0C", "#565652", "#0C0C0C", "#FFFFFF"], dark: ["#0C0C0C", "#1C1C1C", "#F6F6F4", "#ABABA5", "#FF8FB8", "#0C0C0C"], fields: ["#FF8FB8", "#BFE3F2"] },
    { light: ["#C5DDB1", "#D6E8C6", "#10180A", "#3C4A2F", "#10180A", "#D6E8C6"], dark: ["#10180A", "#1D2716", "#E8F2DD", "#A9B79A", "#FF9A6B", "#10180A"], fields: ["#FF9A6B", "#FFF07A"] },
  ],
  fonts: { heading: ["Schibsted Grotesk", [400, 500, 600]], text: ["Schibsted Grotesk", [400, 500, 600]] },
  radius: "0rem",
  rules: [
    "The table is the page: no hero, no cards, no margins at the sides. Lines are 2px in the text colour and shared by the cells, nothing is round.",
    "Two sizes: names and the sentence large, all else 18px. At least eight rows; a number stays with its entry in any order.",
    "The sentence says what is listed, and every filter is a word in it. Colour marks only what can be changed or is touched: filter words, the row under the pointer, the open entry.",
    "In an app the header's last cell is New entry: it opens an empty row on top, inputs in the same columns.",
    "Vary: the columns (price, material, length), what a picture shows, the words of the sentence.",
  ],
  sample: { about: "an architects' list of works", topic: /\barchitect/i, names: [] },
  code: `// src/components/ruled-header.tsx
export function RuledHeader({ name, links }: { name: string; links: { href: string; label: string }[] }) {
  return (
    <header className="flex border-b-2 border-foreground text-lg font-semibold">
      <a href="#" className="flex min-h-14 min-w-0 flex-1 items-center px-4 leading-tight md:px-6">{name}</a>
      {links.map(({ href, label }) => <a key={href} href={href} className="hidden items-center border-l-2 border-foreground px-6 hover:bg-field-1 hover:text-field-foreground md:flex">{label}</a>)}
      <span className="flex items-center border-l-2 border-foreground px-2"><ThemeSwitch first="system" /></span>
    </header>
  );
}

// src/components/filter-word.tsx
export function FilterWord({ label, value, options, onPick }: { label: string; value: string; options: string[]; onPick: (value: string) => void }) {
  return <select aria-label={label} value={value} onChange={(event) => onPick(event.target.value)} className="field-sizing-content max-w-full cursor-pointer appearance-none bg-field-1 px-[0.12em] leading-[1.12] text-field-foreground hover:bg-field-2">{options.map((option) => <option key={option} className="text-lg">{option}</option>)}</select>;
}

// src/components/index-table.tsx: picture fills any box: size-full object-cover, an svg with preserveAspectRatio slice; kinds in small letters
type Entry = { id: string; name: string; kind: string; place: string; year: number; text: string; facts: { label: string; value: string }[]; picture: ReactNode };
const ORDERS: Record<string, (a: Entry, b: Entry) => number> = { "newest first": (a, b) => b.year - a.year, "oldest first": (a, b) => a.year - b.year, "from A to Z": (a, b) => a.name.localeCompare(b.name) };
const ROW = "grid w-full grid-cols-[44px_minmax(0,1fr)_72px] items-center gap-x-3 px-4 text-left text-lg leading-snug md:grid-cols-[72px_minmax(0,1fr)_150px_150px_60px] md:gap-x-6 md:px-6";
export function IndexTable({ noun, entries }: { noun: string; entries: Entry[] }) {
  const kinds = ["every kind", ...new Set(entries.map(({ kind }) => kind))], places = ["everywhere", ...new Set(entries.map(({ place }) => place))];
  const [kind, setKind] = useState(kinds[0]), [place, setPlace] = useState(places[0]), [order, setOrder] = useState("newest first");
  const [open, setOpen] = useState(""), [peek, setPeek] = useState<{ entry: Entry; left: number; top: number }>();
  const shown = entries.filter((entry) => (kind === kinds[0] || entry.kind === kind) && (place === places[0] || entry.place === place)).sort(ORDERS[order]);
  const show = (entry: Entry, x: number, y: number) => setPeek({ entry, left: Math.min(x + 28, innerWidth - 380), top: Math.min(y + 20, innerHeight - 300) });
  return (
    <section>
      <h1 className="px-4 py-9 font-display text-[clamp(36px,5.4vw,84px)] leading-[1.3] font-semibold tracking-[-0.035em] text-balance md:px-6 md:py-12">
        <span aria-live="polite">{shown.length} {noun}</span> of <FilterWord label="Kind" value={kind} options={kinds} onPick={setKind} /> from <span className="whitespace-nowrap"><FilterWord label="Place" value={place} options={places} onPick={setPlace} />,</span> <FilterWord label="Order" value={order} options={Object.keys(ORDERS)} onPick={setOrder} />
      </h1>
      <p aria-hidden className={cn(ROW, "border-y-2 border-foreground py-2 max-md:hidden")}>{["No.", "Name", "Kind", "Place", "Year"].map((head) => <span key={head}>{head}</span>)}</p>
      <ul className="border-foreground max-md:border-t-2">{shown.map((entry) => {
        const on = open === entry.id;
        return (
          <li key={entry.id} className={cn("border-b-2 border-foreground", on && "bg-field-1 text-field-foreground")}>
            <button aria-expanded={on} onClick={() => setOpen(on ? "" : entry.id)} onPointerMove={(event) => show(entry, event.clientX, event.clientY)} onPointerLeave={() => setPeek(undefined)} onBlur={() => setPeek(undefined)}
              onFocus={(event) => show(entry, innerWidth, event.currentTarget.getBoundingClientRect().bottom)} className={cn(ROW, "min-h-20 py-3 hover:bg-field-1 hover:text-field-foreground focus-visible:bg-field-1 focus-visible:text-field-foreground")}>
              <span className="self-start tabular-nums md:self-center">{String(entries.indexOf(entry) + 1).padStart(3, "0")}</span>
              <span className="min-w-0"><b className="block font-display text-[clamp(27px,4.4vw,64px)] leading-none font-medium tracking-[-0.03em]">{entry.name}</b><span className="mt-1.5 block md:hidden">{entry.kind}, {entry.place}, {entry.year}</span></span>
              {[entry.kind, entry.place, entry.year].map((cell) => <span key={cell} className="max-md:hidden">{cell}</span>)}
              <span className="size-18 overflow-hidden md:hidden">{entry.picture}</span>
            </button>
            {on && (
              <div className="grid grid-cols-1 border-t-2 border-field-foreground md:grid-cols-12">
                <div className="aspect-4/3 bg-field-2 md:col-span-6 md:border-r-2 md:border-field-foreground">{entry.picture}</div>
                <div className="flex flex-col md:col-span-6">
                  <p className="p-4 text-xl leading-snug md:p-6 md:text-[26px]">{entry.text}</p>
                  <dl className="mt-auto text-lg">{entry.facts.map(({ label, value }) => <div key={label} className="flex justify-between gap-6 border-t-2 border-field-foreground px-4 py-3 md:px-6"><dt>{label}</dt><dd className="text-right font-semibold">{value}</dd></div>)}</dl>
                </div>
              </div>
            )}
          </li>
        );
      })}</ul>
      {!shown.length && <p className="border-b-2 border-foreground px-4 py-10 text-2xl md:px-6">None of this kind from there. <button onClick={() => { setKind(kinds[0]); setPlace(places[0]); }} className="min-h-11 font-semibold underline">Show all</button></p>}
      {peek && peek.entry.id !== open && <div aria-hidden style={{ left: peek.left, top: peek.top }} className="pointer-events-none fixed z-20 hidden h-[264px] w-[352px] overflow-hidden border-2 border-foreground bg-field-2 lg:block">{peek.entry.picture}</div>}
    </section>
  );
}

// src/components/ruled-cells.tsx: the foot of the page
const SPANS = ["md:col-span-5", "md:col-span-4", "md:col-span-3"];
export function RuledCells({ id, cells }: { id: string; cells: { label: string; children: ReactNode }[] }) {
  return (
    <section id={id} className="grid grid-cols-1 md:grid-cols-12">{cells.map(({ label, children }, index) => (
      <div key={label} className={cn("border-b-2 border-foreground p-4 md:min-h-56 md:border-l-2 md:p-6 md:first:border-l-0", SPANS[index % 3])}><h2 className="mb-3 text-lg font-semibold">{label}</h2><div className="text-2xl leading-tight md:text-[28px]">{children}</div></div>
    ))}</section>
  );
}`,
};
