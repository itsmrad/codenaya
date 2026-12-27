import type { DesignKit } from "./kit";

export const oneLine: DesignKit = {
  look: "one line: a nearly empty page where exactly one sentence is very large and stands on the only line, with one small drawing beside it on that line; all the rest are small words that grow large in place when pressed",
  asked: /\b(?:minimal\w*|(?:clean|simple) (?:look|design|style|layout)|clean (?:page|website|site)|very (?:clean|simple)(?! to)|clean and simple|simple and clean|less is more|reduced to|uncluttered|not cluttered|no clutter|bare|white ?space|lots of (?:space|white|air)|japanese (?:style|look|design|emptiness|minimal\w*)|zen|only (?:text|words)|just (?:text|words)|calm white)\b/gi,
  subject: /\b(?:repair (?:studio|workshop|shop)|(?:piano|instrument) tun(?:er|ing)|one[- ]person (?:studio|business|firm)|copywriter|translator|ceramic(?:s|ist)?|lending list|things (?:i )?lent|shopping list|one[- ]line (?:a day|diary))\b/gi,
  site: true,
  themes: [
    { light: ["#F6F6F4", "#FFFFFF", "#161615", "#62625E", "#C4301C", "#FFFFFF"], dark: ["#131313", "#1E1E1D", "#F1F1EE", "#A6A6A1", "#FF7A61", "#1C0A06"], fields: ["#F4573F", "#D9D9D4"] },
    { light: ["#F2C83A", "#FFE07D", "#19150A", "#55460F", "#97190D", "#FFF4D0"], dark: ["#17130A", "#251F11", "#FBEFC9", "#C2B07C", "#F2C83A", "#19150A"], fields: ["#F08A4B", "#FFF0B8"] },
    { light: ["#EFE4E2", "#FBF5F4", "#26161A", "#6C5257", "#8C1F3B", "#FFFFFF"], dark: ["#1C1214", "#2A1C20", "#F6E8E8", "#C4A8AC", "#F59AAB", "#2B0A13"], fields: ["#F3A3AC", "#D8C3BF"] },
  ],
  fonts: { heading: ["Albert Sans", [400, 500, 600]] },
  radius: "1.75rem",
  rules: [
    "Two sizes on the whole page: LARGE for the one open entry, 18 to 20px for all else. Never a size between them, never two large things.",
    "The first entry is large when the page opens and says in at most seven words what this place does or asks. Everything else, prices, hours, address, a form, is an entry too: 4 to 7 of them, each opens to at most two sentences and one action.",
    "All words start on one axis, 18vw from the left; a small note (price, day) stands right beside its name, never apart from it. The list begins on the first screen. The line starts at the words and runs out of the right edge of the screen. It is the only line and the only colour, with the action button.",
    "No header links, boxes, cards, icons, badges, footer or second column of text. Leave the empty space empty.",
    "In an app the first entry is Ask: what is typed narrows the entries below, Enter keeps it as a new one.",
    "Vary: what stands on the line (an object of the subject, a number, a day), what the notes say (price, person, date), what opens.",
  ],
  sample: { about: "a workshop that mends bowls", topic: /\b(?:bowl|ceramic|mend|repair)/i, names: [] },
  code: `// src/components/entry.tsx: small, or large with its text, its drawing and the line under it
// DRAW HERE, the drawing of an entry: one object of the subject in an svg of 100 by 100, its foot on the lower edge, one flat closed shape in fill-foreground with one detail in fill-field-1
export const LARGE = "font-display text-[clamp(46px,6.2vw,104px)] leading-[0.96] font-medium tracking-[-0.045em]";
export type Entry = { id: string; words: string; note?: string; text?: string; action?: ReactNode; drawing?: ReactNode; field?: ReactNode };
export function EntryRow({ entry: { words, note, text, action, drawing, field }, first, open, onOpen }: { entry: Entry; first: boolean; open: boolean; onOpen: () => void }) {
  const Heading = first ? "h1" : "h2";
  const press = (event: React.MouseEvent<HTMLButtonElement>) => {
    const row = event.currentTarget.closest("li");
    onOpen();
    // What stood above it has folded by then.
    setTimeout(() => { row?.scrollIntoView({ block: "nearest" }); row?.querySelector("textarea")?.focus(); }, 420);
  };
  return (
    <li className="grid grid-cols-[1fr_auto] items-baseline pl-5 md:grid-cols-[16rem_1fr] md:gap-x-6 md:pl-[18vw]">
      <div className={cn("relative min-w-0", (open || !note) && "col-span-2")}>
        <Heading className={cn("motion-safe:transition-[font-size] motion-safe:duration-300", open ? cn(LARGE, words.length > 36 && "text-[clamp(38px,4.6vw,76px)] leading-none", "pt-4 pr-5 wrap-break-word md:max-w-[12em]", drawing && "md:pr-[27vw]") : "font-sans text-xl font-medium tracking-normal")}>
          {open && field ? <><span className="sr-only">{words}</span>{field}</> : (
            <button onClick={press} aria-expanded={open} className={cn("block min-h-13 text-left text-balance", !open && "w-full underline-offset-4 hover:underline")}>{words}</button>
          )}
        </Heading>
        <div inert={!open} className={cn("-ml-5 grid overflow-hidden pl-5 motion-safe:transition-[grid-template-rows] motion-safe:duration-400", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
          <div className="min-h-0">
            <div className="flex flex-wrap items-end justify-between gap-x-2 gap-y-7 pt-6 md:block md:space-y-7 md:pb-9">
              {text && <p className="basis-full pr-5 text-lg leading-[1.55] text-muted-foreground md:max-w-[29em] md:text-xl">{note && <span className="text-foreground">{note}. </span>}{text}</p>}
              <div className="max-md:pb-6">{action}</div>
              {open && drawing && <div aria-hidden className="mr-5 ml-auto size-26 md:absolute md:right-[4vw] md:bottom-5.5 md:mr-0 md:size-[clamp(180px,22vw,340px)]">{drawing}</div>}
            </div>
          </div>
        </div>
        <span aria-hidden className={cn("block h-0.5 origin-left bg-primary motion-safe:transition-transform motion-safe:duration-700", open ? "mb-5 scale-x-100" : "scale-x-0")} />
      </div>
      {note && !open && <p className="pr-5 text-lg text-muted-foreground">{note}</p>}
    </li>
  );
}

// src/components/one-line.tsx: the page is this list and nothing more
export function OneLine({ name, entries }: { name: string; entries: Entry[] }) {
  const [picked, setPicked] = useState("");
  // The first is large until another is opened, and again when that one is closed or gone.
  const large = (entries.find(({ id }) => id === picked) ?? entries[0])?.id;
  return (
    <div className="min-h-dvh overflow-x-clip pb-20" onKeyDown={(event) => { if (event.key === "Escape") setPicked(""); }}>
      <header className="flex items-center justify-between gap-5 px-5 py-4 md:px-11 md:py-6"><a href="/" className="flex min-h-11 items-center text-xl font-semibold">{name}</a><ThemeSwitch first="system" /></header>
      <main className="pt-[4vh]"><ul>
        {entries.map((entry, index) => <EntryRow key={entry.id} entry={entry} first={index === 0} open={entry.id === large} onOpen={() => setPicked(entry.id === large ? "" : entry.id)} />)}
      </ul></main>
    </div>
  );
}

// src/components/ask.tsx: the field of an entry, as large as the words it takes the place of
export function Ask({ ask, value, keep, onType, onKeep }: { ask: string; value: string; keep: string; onType: (value: string) => void; onKeep: (value: string) => void }) {
  const [empty, setEmpty] = useState(false);
  const send = () => { setEmpty(!value.trim()); if (value.trim()) onKeep(value.trim()); };
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); send(); }} className="flex items-end gap-4 pr-5">
      <textarea rows={1} value={value} aria-label={ask} placeholder={ask} aria-invalid={empty} onChange={(event) => { setEmpty(false); onType(event.target.value); }}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); send(); } }}
        className="field-sizing-content min-w-0 pb-[0.15em] flex-1 resize-none bg-transparent outline-3 outline-transparent placeholder:text-muted-foreground" />
      <button aria-label={keep} className="mb-2 grid size-14 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground hover:opacity-90"><ArrowUp className="size-6" /></button>
      {empty && <p role="alert" className="absolute top-0 font-sans text-lg tracking-normal">Write a few words first.</p>}
    </form>
  );
}

// src/components/act.tsx: the one button of an open entry
export const ACT = "inline-flex h-13 items-center rounded-full bg-primary px-7 text-lg font-medium whitespace-nowrap text-primary-foreground hover:opacity-90";`,
};
