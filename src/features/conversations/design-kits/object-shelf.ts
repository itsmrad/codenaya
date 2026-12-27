import type { DesignKit } from "./kit";

export const objectShelf: DesignKit = {
  look: "object shelf: one large cabinet against a painted wall, the name standing on top in big letters, spines, covers, jars and boxes on its boards; one is taken down and lies open: front, spine and back",
  asked: /\b(?:skeuomorph\w*|(?:wood(?:en)?|book|display) ?shel(?:f|ves)|shel(?:f|ves) (?:look|style|wall)|(?:on|off) (?:a |the )?shel(?:f|ves)|like an? (?:old |wooden )?(?:cabinet|cupboard)|cabinet of curiosities|video (?:rental|store|shop)|vhs|(?:game )?cartridges?|spice rack|vinyl (?:records?|look|style|shelf))\b/gi,
  subject: /\b(?:(?:public|town|village|school|home|toy|tool|video) library|librar(?:ies|ian)|book ?(?:shop|store|shel(?:f|ves)|collection)|bookcase|record (?:shop|store|collection)|vinyls?|(?:films?|movies?|games?|board ?games?|records?|stamps?|toys?|tapes?) collection|collectors?|video (?:rental|store|shop)|spices?|pantry|preserves|toy ?shop|antiques?)\b/gi,
  site: true,
  themes: [
    { light: ["#B9CEDB", "#EDF3F5", "#21160F", "#4A3C32", "#74401F", "#FFF3E2"], dark: ["#16191C", "#23282C", "#F2ECE4", "#BFB6AB", "#C98A52", "#1B0F07"], fields: ["#F2B632", "#EC7F62", "#A3C48C", "#8FC3E0"] },
    { light: ["#F2C74A", "#FFF3CF", "#24140F", "#56391F", "#6E2A1C", "#FFF1D8"], dark: ["#1C1410", "#2C211A", "#F7EADB", "#CBB5A0", "#D9976A", "#1D0D06"], fields: ["#F08C6B", "#93C7C0", "#E3A03C", "#D8DDB0"] },
    { light: ["#E6BCAE", "#FBEBE5", "#25140F", "#573A32", "#43241B", "#FCE9DF"], dark: ["#1B1210", "#2B1F1B", "#F8E7E0", "#CDB2A8", "#C08562", "#190B06"], fields: ["#F0B73C", "#E27A5C", "#9CC2AC", "#B4CDE2"] },
  ],
  fonts: { heading: ["Bowlby One", [400]], text: ["Rubik", [400, 500, 600, 700]] },
  radius: "0.625rem",
  rules: [
    "A room: wall, one cabinet almost full width, floor. The name stands on it in big capitals, always whole; the top board says what this is.",
    "3 to 6 things on a board, 12 to 24 in all, never two of one colour side by side. Price or time on the board's edge.",
    "kind: spine for books and tapes, cover for sleeves, games, bags, jar for food, box for sets. Each cover and jar has its own drawing, not in the colour behind it.",
    "The back tells all, with one button; what is taken leaves a gap.",
    "The floor (bg-sidebar): hours, how it works, address in plain columns.",
    "Vary: what stands on top, the boards, the kinds, what the button does (borrow, buy, play it).",
  ],
  sample: { about: "a cupboard full of films to borrow", topic: /\b(?:films?|movies?|video|rental)/i, names: [] },
  code: `// src/components/shelf-item.tsx: colour: 0 to 3
export type ShelfThing = { id: string; name: string; kind: "cover" | "spine" | "jar" | "box"; colour: number; value: string; text: string; facts: [string, string][]; picture?: ReactNode };
const FIELDS = ["bg-field-1", "bg-field-2", "bg-field-3", "bg-field-4"];
const SIDES = "border-r-10 border-l-6 border-r-black/15 border-l-white/35 text-field-foreground";
const SIZES = { cover: "h-50 w-32 md:h-60 md:w-42", spine: "h-46 w-14 md:h-55 md:w-17", jar: "h-42 w-27 md:h-50 md:w-35", box: "h-28 w-40 md:h-34 md:w-50" };
const SHAPES = { cover: "p-2 pb-3", spine: "border-t-[22px] border-t-black/15 py-3", jar: "rounded-2xl pt-2 pb-3", box: "justify-end border-t-[18px] border-t-black/15 p-4" };
const NAMES = { cover: "", spine: "my-auto [writing-mode:vertical-rl]", jar: "w-full bg-card py-2 text-card-foreground", box: "" };
export function ShelfItem({ item: { name, kind, colour, value, picture }, taken, onOpen }: { item: ShelfThing; taken: boolean; onOpen: () => void }) {
  return (
    <li className="flex grow flex-col items-center justify-end">
      <button onClick={onOpen} aria-haspopup="dialog" className={cn("flex flex-col text-center text-base leading-tight font-semibold transition-transform motion-safe:hover:-translate-y-3 md:text-lg", SIZES[kind])}>
        {kind === "jar" && !taken && <i aria-hidden className="mx-auto h-6 w-4/5 shrink-0 rounded-t-lg bg-foreground" />}
        <span className={cn("flex min-h-0 grow flex-col items-center", SHAPES[kind], taken ? "justify-center border-2! border-dashed border-input! text-muted-foreground" : cn(SIDES, FIELDS[colour]))}>
          {!taken && (kind === "cover" || kind === "jar") && <span className={cn("grid min-h-0 w-full grow place-items-center", kind === "jar" && "p-2")}>{picture}</span>}
          <span className={taken && kind !== "spine" ? "" : NAMES[kind]}>{name}</span>
        </span>
      </button>
      <span className="w-full border-t-8 border-white/20 bg-primary py-2 text-center font-semibold"><span className="rounded-sm bg-primary-foreground px-2 py-0.5 text-primary">{taken ? "Out" : value}</span></span>
    </li>
  );
}

// src/components/open-item.tsx: taken down: front, spine, back
export function OpenItem({ item: { name, colour, text, value, facts, picture }, action, onTake, onClose }: { item: ShelfThing; action: string; onTake: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} onClose={onClose} aria-label={name} className="m-auto max-h-[94dvh] w-[min(1120px,calc(100vw-24px))] max-w-none overflow-y-auto rounded-xl bg-card backdrop:bg-black/65 motion-safe:transition motion-safe:starting:translate-y-24">
      <div className={cn("grid grid-cols-1 text-field-foreground md:min-h-[600px] md:grid-cols-[1fr_84px_1.1fr]", FIELDS[colour])}>
        <div className="flex flex-col gap-5 p-6 md:p-9">
          <div className="grid h-40 grow place-items-center">{picture}</div>
          <h2 className="font-display text-[clamp(32px,4.2vw,58px)] leading-none text-balance">{name}</h2>
        </div>
        <b aria-hidden className="hidden bg-black/15 pt-9 pr-3 pl-6 text-2xl [writing-mode:vertical-rl] md:block">{name}</b>
        <div className="flex flex-col bg-card p-6 text-card-foreground md:p-9">
          <button onClick={() => dialog.current?.close()} className="inline-flex h-11 items-center gap-2 self-end rounded-lg px-3 font-semibold hover:bg-secondary">Put it back<X className="size-5" /></button>
          <p className="mt-3 text-xl leading-relaxed">{text}</p>
          <dl className="my-7 border-t-2 border-foreground text-lg">{facts.map(([label, fact]) => <div key={label} className="flex justify-between gap-5 border-b border-border py-3"><dt className="text-muted-foreground">{label}</dt><dd className="text-right font-semibold">{fact}</dd></div>)}</dl>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-4"><span className="font-display text-[clamp(26px,3vw,36px)]">{value}</span><button onClick={() => { onTake(); dialog.current?.close(); }} className="h-13 rounded-lg bg-primary px-7 text-lg font-semibold text-primary-foreground">{action}</button></div>
        </div>
      </div>
    </dialog>
  );
}

// src/components/cabinet.tsx: top: a drawing beside the name; action: the button on the back
const WIDTHS = ["md:col-span-7", "md:col-span-5", "md:col-span-5", "md:col-span-7"];
export function Cabinet({ name, line, top, shelves, action }: { name: string; line: string; top?: ReactNode; shelves: { name: string; items: ShelfThing[] }[]; action: string }) {
  const [open, setOpen] = useState<ShelfThing>(), [taken, setTaken] = useState<string[]>([]);
  const out = open && taken.includes(open.id), longest = Math.max(...name.split(" ").map((word) => word.length));
  return (
    <section className="mx-auto max-w-[1400px] px-3 md:px-8">
      <div className="relative flex items-end justify-between gap-6 px-3 pt-8 md:px-8">
        <h1 style={{ fontSize: "min(" + (name.length > 28 ? "max(32px,5vw)" : "clamp(44px,8vw,124px)") + ", " + 100 / longest + "vw)" }} className="mb-1.5 font-display leading-[0.95] tracking-[-0.02em] text-balance uppercase [text-box:trim-end_cap_alphabetic]">{name}</h1>
        <div className="hidden h-52 w-1/5 md:block">{top /* DRAW HERE: a plant, a lamp or a radio, its feet on the lower edge */}</div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 rounded-t-xl bg-primary px-5 py-6 text-primary-foreground md:px-8">
        <p className="max-w-[44ch] text-xl leading-snug font-medium">{line}</p>
        <b aria-live="polite" className="text-xl">{shelves.flatMap(({ items }) => items).length - taken.length} on the shelves</b>
      </div>
      <div className="grid grid-cols-1 gap-x-4 bg-primary px-3 pb-3 md:grid-cols-12 md:px-4">
        {shelves.map((shelf, index) => (
          <section key={shelf.name} className={cn("flex flex-col border-t-8 border-black/10 bg-card pt-4 text-card-foreground md:last:odd:col-span-12", WIDTHS[index % 4])}>
            <h2 className="px-5 font-display text-2xl">{shelf.name}</h2>
            <ul className="mt-auto flex flex-wrap gap-y-7 pt-6">{shelf.items.map((item) => <ShelfItem key={item.id} item={item} taken={taken.includes(item.id)} onOpen={() => setOpen(item)} />)}</ul>
          </section>
        ))}
      </div>
      <div aria-hidden className="mx-10 h-9 border-x-[28px] border-primary" />
      {open && <OpenItem item={open} action={out ? "Return it" : action} onTake={() => setTaken(out ? taken.filter((id) => id !== open.id) : [...taken, open.id])} onClose={() => setOpen(undefined)} />}
    </section>
  );
}`,
};
