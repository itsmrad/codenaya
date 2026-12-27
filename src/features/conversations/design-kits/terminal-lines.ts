import type { DesignKit } from "./kit";

export const terminalLines: DesignKit = {
  look: "text screen: the page is one old monitor in a monospace face, panels with the title set into the border line, dotted leaders, a tree, a prompt that answers, numbered keys along the bottom",
  asked: /\b(?:terminal[- ](?:style|look|like|theme|design|website|site|app|ui|screen|feel|aesthetic)|(?:like|as|in) an? (?:old |computer |green )*terminal|hackers?(?! ?news)|command[- ]?(?:line|prompt)|console (?:look|style|screen)|(?:green|amber|orange) (?:screen|monitor|phosphor|text|on black)|old (?:computer screen|monitor)s?|phosphor|crt|ascii|text[- ](?:mode|panes?|screen)|monospaced?|unix|dos[- ](?:style|look|screen))\b/gi,
  subject: /\b(?:log ?books?|night logs?|observator(?:y|ies)|ham radio|amateur radio|radio amateurs?|home ?lab|servers?|uptime|change ?logs?|release notes|command[- ]line tools?|shell scripts?|capture the flag|ctf|text adventures?|escape rooms?|bulletin boards?|open[- ]source)\b/gi,
  site: true,
  themes: [
    { light: ["#FFB627", "#FFC453", "#1F1200", "#563600", "#1F1200", "#FFC453"], dark: ["#140D04", "#1F1508", "#FFD9A0", "#CFA05A", "#FFB000", "#1A0F00"], fields: ["#FFB000", "#FF7A45", "#FFF3D0"] },
    { light: ["#E9F2E1", "#F7FBF2", "#101C12", "#465645", "#142015", "#C6F5B8"], dark: ["#07100A", "#0E1B12", "#C9F5C4", "#83B585", "#5CF27E", "#04140A"], fields: ["#5CF27E", "#FFD45C", "#FF9270"] },
    { light: ["#D9DDE3", "#EEF0F3", "#0D1533", "#454D68", "#8C1C13", "#FFFFFF"], dark: ["#0C1C7A", "#132797", "#FFFFFF", "#C3CEFF", "#FFE14D", "#0A1450"], fields: ["#FFE14D", "#7FE3F0", "#FF9A8A"] },
  ],
  modes: "dark first",
  fonts: { heading: ["VT323", [400]], text: ["Geist Mono", [400, 500, 600, 700]] },
  radius: "0rem",
  rules: [
    "All text is font-mono (--font-mono is Geist Mono, Vite: @fontsource/geist-mono), 16px and up; only the h1 takes the heading face and says plainly what this is: clamp(56px,8.6vw,132px) leading-[0.82] in VT323, in any other face clamp(36px,4.8vw,72px) leading-none.",
    "TextScreen is the page: three or four sections, labels of at most 8 letters. Each item in the tree has an answer of one sentence, printed above the prompt line.",
    "Every box is a Pane; the first is double with the h1, one button and the picture. The others stand below in unlike widths, gap-6. Values stand in Leaders.",
    "A form is a Pane, label over h-12 border-2 border-input fields. No typing effect.",
    "Vary: the sections, what the prompt can do (add, tick off, count), the picture and its letter.",
  ],
  sample: { about: "a night logbook", topic: /\b(?:log ?book|observator)/i, names: [] },
  code: `// src/components/pane.tsx: a legend cuts the border line by itself, on any ground
export function Pane({ title, double, className, children }: { title: string; double?: boolean; className?: string; children: ReactNode }) {
  return (
    <fieldset className={cn("min-w-0 rounded-none bg-card px-4 pt-3 pb-5 md:px-6", double ? "border-[6px] border-double border-foreground" : "border-2 border-foreground", className)}>
      <legend className="px-2"><h2 className="rounded-none bg-foreground px-2.5 font-mono text-base font-bold text-background">{title}</h2></legend>
      {children}
    </fieldset>
  );
}

// src/components/leaders.tsx: share, 0 to 100, adds a bar of cells
export function Leaders({ rows }: { rows: { name: string; note?: string; value: string; share?: number }[] }) {
  return (
    <ul>{rows.map(({ name, note, value, share }) => (
      <li key={name} className="py-2.5">
        <p className="flex items-baseline gap-3 font-semibold"><span>{name}</span><i aria-hidden className="min-w-6 flex-1 border-b-2 border-dotted border-muted-foreground" /><span className="shrink-0 tabular-nums">{value}</span></p>
        {note && <p className="text-muted-foreground">{note}</p>}
        {share !== undefined && <p aria-hidden className="mt-2 flex h-3.5 gap-[3px]">{Array.from({ length: 20 }, (_, cell) => <i key={cell} className={cn("flex-1", cell * 5 < share ? "bg-primary" : "bg-border")} />)}</p>}
      </li>
    ))}</ul>
  );
}

// src/components/letter-picture.tsx: a flat drawing seen through rows of letters
export function LetterPicture({ label, children }: { label: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 800 600" role="img" aria-label={label} className="block size-full">
      <defs>
        <pattern id="letters" width="13" height="18" patternUnits="userSpaceOnUse"><text x="0" y="16" fontSize="21" fontWeight="700" fill="white" className="font-mono">#</text></pattern>
        <mask id="typed"><rect width="800" height="600" fill="url(#letters)" /></mask>
      </defs>
      <g mask="url(#typed)">{children /* DRAW HERE: one scene of the subject, 5 to 9 large flat shapes in fill-primary, fill-field-2, fill-muted-foreground, no ground */}</g>
    </svg>
  );
}

// src/components/text-screen.tsx: the open section is in the address, so Back works; side is a Pane that stays
type Section = { id: string; label: string; items?: { name: string; answer: string }[]; body: ReactNode };
export function TextScreen({ name, sections, side }: { name: string; sections: Section[]; side?: ReactNode }) {
  const ids = sections.map(({ id }) => id).join();
  const [open, setOpen] = useState(sections[0].id), [said, setSaid] = useState({ line: "", answer: "" });
  useEffect(() => {
    const all = ids.split(","), stop = new AbortController();
    const read = () => { const id = location.hash.slice(1); setOpen(all.includes(id) ? id : all[0]); scrollTo(0, 0); };
    read();
    addEventListener("hashchange", read, stop);
    addEventListener("keydown", ({ key, ctrlKey, metaKey, altKey, target }) => {
      const id = all[Number(key) - 1];
      if (id && !ctrlKey && !metaKey && !altKey && !(target as Element).closest("input, textarea, select")) location.hash = id;
    }, stop);
    return () => stop.abort();
  }, [ids]);
  const run = (line: string) => {
    const word = line.trim().toLowerCase();
    if (!word) return;
    const section = sections.find(({ label }) => label.toLowerCase().startsWith(word));
    const item = sections.flatMap(({ items = [] }) => items).find((one) => one.name.toLowerCase().includes(word));
    if (section) location.hash = section.id;
    setSaid({ line: section ? "" : line, answer: item?.answer ?? "Type " + sections.map(({ label }) => label.toLowerCase()).join(", ") + " or a name you see." });
  };
  return (
    <div className="flex min-h-dvh flex-col font-mono">
      <header className="flex items-center gap-4 border-b-2 border-foreground px-4 py-1 md:px-6">
        <a href="#" className="mr-auto flex min-h-11 items-center text-lg leading-tight font-bold">{name}</a><ThemeSwitch first="dark" />
      </header>
      <div className="mx-auto grid w-full max-w-[1500px] flex-1 grid-cols-1 items-start gap-6 px-4 py-6 md:px-6 lg:grid-cols-[290px_minmax(0,1fr)]">
        <aside className="grid gap-6 max-lg:order-last lg:sticky lg:top-6"><nav aria-label="Contents" className="max-lg:hidden"><Pane title="contents"><ul>{sections.map(({ id, label, items = [] }) => (
          <li key={id}>
            <a href={"#" + id} aria-current={id === open} className="flex min-h-11 items-center rounded-none px-2 font-bold hover:bg-secondary aria-[current=true]:bg-primary aria-[current=true]:text-primary-foreground">{label}</a>
            {id === open && <ul className="mb-3 ml-4">{items.map((item) => (
              <li key={item.name} className="relative border-foreground pl-6 not-last:border-l-2 last:ml-0.5 before:absolute before:top-0 before:-left-0.5 before:h-1/2 before:w-4 before:border-b-2 before:border-l-2"><button onClick={() => run(item.name)} className="min-h-11 w-full text-left leading-tight hover:underline">{item.name}</button></li>
            ))}</ul>}
          </li>
        ))}</ul></Pane></nav>{side}</aside>
        <main className="min-w-0">{sections.find(({ id }) => id === open)?.body}</main>
      </div>
      <footer className="sticky bottom-0 z-10 border-t-2 border-foreground bg-background">
        <div role="status" className="bg-secondary">{said.line && <p className="px-4 py-3 md:px-6"><b className="mr-3">&gt; {said.line}</b>{said.answer}</p>}</div>
        <div className="flex items-center gap-1 px-4 py-0.5 text-xl md:px-6">
          <b aria-hidden className="bg-primary px-2.5 text-primary-foreground">&gt;</b>
          <input aria-label="Command" onKeyDown={({ key, currentTarget: field }) => { if (key === "Enter") { run(field.value); field.value = ""; } }} placeholder={"type help or " + sections[1].label.toLowerCase()} className="h-14 min-w-0 flex-1 bg-transparent px-2 placeholder:text-muted-foreground" />
        </div>
        <div className="flex gap-0.5 md:gap-3 md:px-6 md:pb-3">
          {[...sections, { id: "help", label: "Help" }].map(({ id, label }, index) => (
            <button key={id} aria-pressed={id === open} onClick={() => run(label)} className="flex h-12 items-center justify-center overflow-hidden rounded-none bg-secondary font-bold max-md:flex-1 aria-pressed:bg-primary aria-pressed:text-primary-foreground md:pr-4 md:pl-1.5">
              <kbd className="mr-3 grid h-9 w-8 place-items-center bg-foreground font-mono text-background max-md:hidden">{id === "help" ? "?" : index + 1}</kbd>{label}
            </button>
          ))}
        </div>
      </footer>
    </div>
  );
}`,
};
