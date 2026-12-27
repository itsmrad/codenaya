import type { DesignKit } from "./kit";

export const sheetDrawing: DesignKit = {
  look: "technical drawing sheet: a double frame with zone letters, one large line drawing with lines to numbered balloons, its parts list at the right, the facts in a title block at the lower right",
  asked: /\b(?:blue ?prints?|cyanotypes?|(?:technical|engineering|patent|construction|architect(?:'?s|ural)?|workshop) (?:drawings?|diagrams?|plans?|sheets?)|exploded(?: view| parts)?|cut ?aways?|schematics?|patents?|drafting (?:table|paper|look|style)|(?:assembly|flat[- ]pack|building) instructions?|instruction (?:manual|booklet|leaflet)s?|leader lines|title block|parts (?:list|diagram)s?|how it (?:is|was) (?:built|put together))\b/gi,
  subject: /\b(?:architects?|architecture|engineers?|engineering|inventors?|inventions?|floor ?plans?|house plans?|spare parts?|repair (?:guides?|manuals?)|repairable|machine shops?|mechanisms?|boat ?build(?:er|ers|ing)|prototypes?|tool ?makers?|watch ?makers?|joinery)\b/gi,
  site: true,
  themes: [
    { light: ["#123A6B", "#1A4A85", "#F3F8FF", "#C3D6F0", "#FFD45C", "#10284A"], fields: ["#FFD45C", "#BFE0FF", "#FFB59C"] },
    { light: ["#DFE2E1", "#FBFCFB", "#15191B", "#50585B", "#C22A1C", "#FFFFFF"], fields: ["#FFB3A3", "#CFE0E6", "#F6DE8D"] },
    { light: ["#D8C49A", "#EFE1C0", "#21170B", "#594828", "#21170B", "#F6EBD0"], fields: ["#E9C46A", "#DDB58C", "#C9CCA0"] },
  ],
  modes: "one",
  fonts: { heading: ["National Park", [500, 600, 700]], text: ["Barlow", [400, 500, 600, 700]] },
  radius: "0rem",
  rules: [
    "FirstSheet fills the first screen: an h1 of 3 to 7 words says what the thing is, 4 to 8 parts. Each further section is a numbered Sheet.",
    "Line drawings only: closed shapes in one line weight, the group fills them; details take fill-none and strokeWidth 1. Side view, plan or section, no perspective.",
    "A part's value is a true fact (size, price, state). No invented tolerances, no stamps, no small print.",
    "In an app a value is a state (worn, ordered), and what is done to the picked part stands under the drawing.",
    "Vary: a thing taken apart, a house plan with rooms as parts, a section, steps as figures.",
  ],
  sample: { about: "a lamp one can repair", topic: /\b(?:lamps?|torch(?:es)?|flashlights?)\b/i, names: [] },
  code: `// src/components/sheet.tsx: the frame around each section
export function Sheet({ id, title, no, children }: { id: string; title?: string; no: number; children: ReactNode }) {
  const zone = "grid flex-1 place-items-center border-foreground not-first:border-l max-md:nth-[n+5]:hidden";
  return (
    <section id={id} className="relative m-2 rounded-none border border-foreground bg-card py-7 md:m-6 md:p-8">
      {["top-0", "bottom-0"].map((edge) => <div key={edge} aria-hidden className={cn("absolute inset-x-0 flex h-7 text-sm font-semibold md:inset-x-8 md:h-8", edge)}>{[..."12345678"].map((sign) => <span key={sign} className={zone}>{sign}</span>)}</div>)}
      {["left-0", "right-0"].map((edge) => <div key={edge} aria-hidden className={cn("absolute inset-y-8 flex w-8 flex-col text-sm font-semibold max-md:hidden", edge)}>{[..."ABCDE"].map((sign) => <span key={sign} className={cn(zone, "not-first:border-t not-first:border-l-0")}>{sign}</span>)}</div>)}
      <div className="border-y-2 border-foreground md:border-x-2">
        {title && <div className="flex flex-wrap items-end justify-between gap-4 border-b border-foreground px-5 pt-12 pb-7 md:px-10"><h2 className="font-display text-[clamp(32px,4vw,56px)] leading-none font-semibold text-balance">{title}</h2><p className="text-lg font-semibold">Sheet {no}</p></div>}
        {children}
      </div>
    </section>
  );
}

// src/components/parts-drawing.tsx: 1000 by 560. at: where the part's line ends. In a thing taken apart, slide: how far the part moves along the axis (y 280) to its place; inside: others cover it there. children: what is no part (walls, trees)
export type Part = { id: string; name: string; note: string; value: string; at: [number, number]; slide?: number; inside?: boolean; drawing: ReactNode };
export function PartsDrawing({ title, parts, picked, onPick, children }: { title: string; parts: Part[]; picked: string; onPick: (id: string) => void; children?: ReactNode }) {
  const [shut, setShut] = useState(0);
  const moved = ({ slide = 0 }: Part) => (slide * shut) / 100;
  const level = ({ id, inside }: Part) => id === picked ? 2 : inside ? 0 : 1;
  const marks = [false, true].flatMap((low) => parts.filter(({ at }) => at[1] > 280 === low).sort((a, b) => a.at[0] - b.at[0]).map((part, index, row) => ({ part, on: part.id === picked, x: (((index + 0.5) * 2000) / row.length + part.at[0]) / 3, y: low ? 526 : 34 })));
  return (
    <figure>
      <div className="relative">
        <svg viewBox="0 0 1000 560" role="img" aria-label={title} strokeWidth="2" strokeLinejoin="round" className="block w-full fill-none stroke-foreground [&_*]:[vector-effect:non-scaling-stroke]">
          {parts.some(({ slide }) => slide) && <path d="M5 280H995" strokeWidth="1" strokeDasharray="18 5 4 5" />}
          {[...parts].sort((a, b) => level(a) - level(b)).map((part) => (
            <g key={part.id} transform={"translate(" + moved(part) + " 0)"} onClick={() => onPick(part.id)} className={cn("cursor-pointer", part.id === picked ? "fill-field-1 stroke-field-foreground" : "fill-card")}>{part.drawing}</g>
          ))}
          <g className="pointer-events-none">{children}</g>
          {marks.map(({ part, on, x, y }) => <path key={part.id} d={"M" + x + " " + y + "L" + (part.at[0] + moved(part)) + " " + part.at[1] + "m-4 0a4 4 0 1 0 8 0a4 4 0 1 0-8 0"} strokeWidth={on ? 3 : 1} className={on ? "fill-primary stroke-primary" : "fill-foreground"} />)}
        </svg>
        {marks.map(({ part, on, x, y }) => (
          <button key={part.id} aria-label={part.name} aria-pressed={on} onPointerEnter={() => onPick(part.id)} onClick={() => onPick(part.id)} style={{ left: x / 10 + "%", top: y / 5.6 + "%" }}
            className="absolute grid size-11 -translate-1/2 place-items-center rounded-full border-2 border-foreground bg-background text-lg font-semibold aria-pressed:bg-primary aria-pressed:text-primary-foreground">{parts.indexOf(part) + 1}</button>
        ))}
      </div>
      {parts.some(({ slide }) => slide) && <label className="mx-auto mt-3 flex min-h-11 max-w-md items-center gap-4 font-semibold">Apart<input type="range" value={shut} onChange={(event) => setShut(Number(event.target.value))} className="min-w-0 flex-1 accent-primary" />Together</label>}
    </figure>
  );
}

// src/components/first-sheet.tsx: three facts
type Link = { href: string; label: string };
export function FirstSheet({ name, links, title, text, list, parts, facts, action, children }: { name: string; links: Link[]; title: string; text: string; list: string; parts: Part[]; facts: { label: string; value: string }[]; action: Link; children?: ReactNode }) {
  const [picked, setPicked] = useState(parts[0].id);
  return (
    <Sheet id="top" no={1}>
      <header className="flex border-b border-foreground font-semibold">
        <a href="#top" className="mr-auto flex min-h-14 items-center px-4 font-display text-xl leading-tight md:px-10">{name}</a>
        {links.map(({ href, label }) => <a key={href} href={href} className="hidden items-center border-l border-foreground px-6 hover:bg-secondary md:flex">{label}</a>)}
        <a href={action.href} className="grid max-w-36 place-items-center bg-primary p-3 leading-tight text-primary-foreground md:hidden">{action.label}</a>
      </header>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 px-4 pt-8 pb-6 md:px-10 md:pt-10">
          <h1 className="font-display text-[clamp(38px,5vw,76px)] leading-[0.95] font-semibold tracking-tight text-balance">{title}</h1>
          <p className="mt-4 mb-6 max-w-[42em] text-lg md:text-xl">{text}</p>
          <PartsDrawing title={title} parts={parts} picked={picked} onPick={setPicked}>{children}</PartsDrawing>
        </div>
        <div className="flex flex-col border-foreground max-lg:border-t lg:border-l">
          <h2 className="border-b border-foreground px-5 py-3 font-display text-xl font-semibold">{list}</h2>
          <ol>{parts.map(({ id, name, note, value }, index) => (
            <li key={id} className="border-b border-border"><button aria-pressed={id === picked} onPointerEnter={() => setPicked(id)} onClick={() => setPicked(id)} className="group grid w-full grid-cols-[24px_1fr_auto] gap-3 px-5 py-2.5 text-left text-lg aria-pressed:bg-field-1 aria-pressed:text-field-foreground">
              <b>{index + 1}</b><span className="font-semibold">{name}<span className="block text-base font-normal text-muted-foreground group-aria-pressed:text-field-foreground">{note}</span></span><span>{value}</span>
            </button></li>
          ))}</ol>
          <dl className="mt-auto grid grid-cols-2 border-foreground lg:border-t-2">{facts.map(({ label, value }) => <div key={label} className="border-b border-foreground px-5 py-3 first:col-span-2 even:border-r"><dt className="text-muted-foreground">{label}</dt><dd className="text-lg font-semibold">{value}</dd></div>)}</dl>
          <a href={action.href} className="bg-primary p-5 text-center text-xl font-semibold text-primary-foreground hover:bg-foreground hover:text-background">{action.label}</a>
        </div>
      </div>
    </Sheet>
  );
}

// src/components/figures.tsx: in a Sheet; size stands on a dimension line
export function Figures({ figures }: { figures: { name: string; text: string; size?: string; drawing: ReactNode }[] }) {
  const end = "h-4 flex-1 border-foreground after:block after:h-1/2 after:border-b after:border-foreground";
  return (
    <ol className="grid grid-cols-1 md:grid-cols-12">
      {figures.map(({ name, text, size, drawing }, index) => (
        <li key={name} className={cn("border-foreground px-5 py-9 md:px-10", ["md:col-span-7", "md:col-span-5 md:border-l", "md:col-span-5", "md:col-span-7 md:border-l"][index % 4], index > 1 ? "border-t" : "max-md:not-first:border-t")}>
          <div className="mx-auto mb-7 max-w-80">
            <div className="h-64">{drawing}</div>
            {size && <p className="mt-4 flex items-center gap-3 text-lg font-semibold"><i aria-hidden className={cn(end, "border-l")} />{size}<i aria-hidden className={cn(end, "border-r")} /></p>}
          </div>
          <h3 className="font-display text-2xl font-semibold">Fig. {index + 1}: {name}</h3><p className="mt-1 text-lg">{text}</p>
        </li>
      ))}
    </ol>
  );
}`,
};
