import type { DesignKit } from "./kit";

export const photocopyZine: DesignKit = {
  look: "photocopied zine: a stapled booklet lying crooked on a coloured ground, black and white pages, letters so large that the page cuts them off, coarse print dots, typed lines on pasted strips, tape, words circled by hand",
  asked: /\b(?:zines?|fan ?zines?|punk|riot|photocop(?:y|ied|ier)|xerox(?:ed)?|copy shop|grunge|gritty|anti[- ]?design|diy (?:look|style|flyer|poster|guide)|cut and paste|stapled|booklet|typewriter|half ?tone|print dots|underground (?:press|look|style)|rebellious|scrappy|ugly on purpose)\b/gi,
  subject: /\b(?:zines?|fan ?zines?|punk|hardcore|garage band|rehearsal room|protests?|manifestos?|activis[mt]s?|collectives?|mutual aid|tenants'? union|guerr?illa|dive bar|noise (?:night|label)|tape label|diy (?:venue|space|label)|anti[- ]?to-?do)\b/gi,
  site: true,
  themes: [
    { light: ["#FF86A3", "#FBFAF8", "#131112", "#4C2A35", "#131112", "#FBFAF8"], dark: ["#33101C", "#151213", "#F7F3F1", "#CDB6BC", "#FF86A3", "#1E0A11"], fields: ["#FFE04A", "#FF9FB6", "#BFE0EA"] },
    { light: ["#CDDD45", "#FAFBF4", "#12130D", "#454A1B", "#12130D", "#FAFBF4"], dark: ["#23270E", "#12130E", "#F5F6E9", "#C1C59F", "#CDDD45", "#14160A"], fields: ["#FF9A66", "#CDDD45", "#F9B4CB"] },
    { light: ["#BFCBD3", "#FAFAF9", "#141416", "#444C52", "#BE1220", "#FFF5F3"], dark: ["#1D2429", "#121315", "#F3F3F1", "#B4BCC1", "#FF7D72", "#260907"], fields: ["#FFDC3D", "#FF9388", "#D3DEE4"] },
  ],
  fonts: { heading: ["Anton", [400]], text: ["Courier Prime", [400, 700]] },
  radius: "0rem",
  rules: [
    "4 to 10 pages, black and white in turn.",
    "Each page has one thing far too large: Loud lines of 4 to 11 letters, a picture, a number. Beside it typed lines of 18 to 21px, 24px from the edge, 72px from the foot.",
    "A picture lies on coloured paper: black shapes, or a photo in grayscale contrast-200, with Dots in the paper's colour over it. Tape says a date; an Arrow points at one Circled fact.",
    "Nothing pasted covers words; it lies crooked by 1 to 4 degrees.",
    "An app opens on its CrossedList; the page beside it says in Loud how many are left.",
    "Vary: the ground, which pages are black, the ending.",
  ],
  sample: { about: "a gardeners' zine", topic: /\b(?:garden|zine|plants?)/i, names: [] },
  code: `// src/components/paste.tsx
export const Dots = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 160 160" preserveAspectRatio="xMidYMid slice" aria-hidden className={cn("pointer-events-none absolute inset-0 size-full", className)}>
    {Array.from({ length: 40 }, (_, row) => <path key={row} d={"M" + (row % 2) * 2 + " " + (row * 4 + 2) + "h170"} strokeWidth={row * 0.115} strokeDasharray="0 4" strokeLinecap="round" stroke="currentColor" />)}
  </svg>
);
export const Tape = ({ className, children }: { className?: string; children?: ReactNode }) => (
  <span className={cn("inline-block bg-field-1 px-6 py-2 text-lg font-bold whitespace-nowrap text-field-foreground [clip-path:polygon(0_0,3%_25%,0_50%,3%_75%,0_100%,100%_100%,97%_75%,100%_50%,97%_25%,100%_0)]", className)}>{children}</span>
);
export const Strip = ({ children, ink }: { children: ReactNode; ink?: boolean }) => <span className={cn("box-decoration-clone px-2.5 py-1 leading-[1.75]", ink ? "bg-foreground text-card" : "bg-card text-card-foreground")}>{children}</span>;
export const Circled = ({ children }: { children: ReactNode }) => (
  <b className="relative inline-block whitespace-nowrap">{children}
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden className="absolute -top-3 -left-6 h-[calc(100%+24px)] w-[calc(100%+48px)] text-primary"><path d="M84 7C50-4 4 4 3 21s92 24 94 1S44 0 9 9" fill="none" stroke="currentColor" strokeWidth="4" vectorEffect="non-scaling-stroke" /></svg>
  </b>
);
export const Arrow = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 100 80" aria-hidden className={cn("h-20 w-25", className)} fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round"><path d="M5 8C12 50 44 66 90 58" /><path d="M72 42l20 16-22 16" /></svg>
);
// Each line a little wider than the page, whose edge cuts it
export function Loud({ lines, as: Tag = "h2" }: { lines: string[]; as?: "h1" | "h2" | "p" }) {
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const page = box.current!;
    const fit = () => ([...page.children] as HTMLElement[]).forEach((line) => {
      line.style.fontSize = "100px";
      if (line.offsetWidth) line.style.fontSize = Math.min((106 * page.clientWidth) / line.offsetWidth, 440) + "px";
    });
    const watch = new ResizeObserver(fit);
    watch.observe(page);
    document.fonts.ready.then(fit);
    return () => watch.disconnect();
  }, [lines.join()]);
  return (
    <Tag><span className="sr-only">{lines.join(" ")}</span>
      <span ref={box} aria-hidden className="flex flex-col items-center overflow-hidden font-display leading-none uppercase">{lines.map((line) => <span key={line} className="-my-[0.06em] shrink-0 whitespace-nowrap">{line}</span>)}</span>
    </Tag>
  );
}

// src/components/zine.tsx
// theme file: @keyframes flip { from { transform: translateX(var(--from)) rotate(5deg); } }
// DRAW HERE in body: flat black shapes
type ZinePage = { label: string; ink?: boolean; body: ReactNode };
export function Zine({ name, pages, action }: { name: string; pages: ZinePage[]; action: ReactNode }) {
  const [at, setAt] = useState(0), left = at - (at % 2);
  const turn = (by: number) => { const to = at + by * (matchMedia("(min-width: 1024px)").matches ? 2 : 1); if (pages[to]) setAt(to); };
  useEffect(() => {
    const keys = ({ key, target }: KeyboardEvent) => {
      const by = { ArrowRight: 1, ArrowLeft: -1 }[key];
      if (by && !(target as HTMLElement).closest("input, textarea")) turn(by);
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  });
  const flap = "h-12 bg-primary px-5 text-lg font-bold whitespace-nowrap text-primary-foreground";
  return (
    <div className="mx-auto max-w-[1160px] overflow-x-clip px-3 pb-4 lg:px-8">
      <header className="flex items-center justify-between py-4 text-lg font-bold"><span className="-rotate-1"><Strip ink>{name}</Strip></span>{action}</header>
      <main className="relative grid -rotate-[0.8deg] lg:grid-cols-2">
        <i aria-hidden className="absolute inset-1 rotate-[1.6deg] bg-field-3" />
        {pages.map(({ label, ink, body }, index) => (
          <section key={label} aria-label={label} className={cn("relative min-h-[640px] flex-col overflow-hidden rounded-sm bg-card motion-safe:animate-[flip_.3s_steps(4)] lg:min-h-[720px]", ink && "bg-foreground text-card", index === at ? "flex" : "hidden", index === left || index === left + 1 ? "lg:flex" : "lg:hidden", index % 2 ? "origin-top-left rotate-[0.6deg] [--from:-60px]" : "[--from:60px]")}>
            {body}
            <span className={cn("absolute bottom-4 bg-field-1 px-2.5 text-lg font-bold text-field-foreground", index % 2 ? "right-5" : "left-5")}>{index + 1}</span>
          </section>
        ))}
        {[18, 70].map((top) => <i key={top} aria-hidden style={{ top: top + "%" }} className="absolute left-1/2 hidden h-14 w-2.5 -translate-x-1/2 border-2 border-foreground bg-card lg:block" />)}
      </main>
      <nav aria-label="Pages" className="sticky bottom-0 z-20 -mx-3 mt-3 flex items-center justify-between bg-background p-3 text-lg font-bold lg:-mx-8 lg:px-8">
        <button onClick={() => turn(-1)} className={cn(flap, at === 0 && "invisible")}>Back</button>
        <span aria-live="polite">{at + 1} of {pages.length}</span>
        <button onClick={() => turn(1)} className={cn(flap, !pages[at + 1] && "invisible", !pages[left + 2] && "lg:invisible")}>Turn over</button>
      </nav>
    </div>
  );
}

// src/components/crossed-list.tsx
type Line = { id: string; text: string; note: string; done: boolean };
export function CrossedList({ lines, onToggle, onAdd }: { lines: Line[]; onToggle: (id: string) => void; onAdd?: (text: string) => void }) {
  return (
    <div className="px-6 pb-20 lg:px-10">
      <ul>{lines.map(({ id, text, note, done }) => (
        <li key={id} className="border-b-2 border-dashed border-border"><button aria-pressed={done} onClick={() => onToggle(id)} className="grid w-full grid-cols-[32px_1fr] py-3 text-left">
          <span aria-hidden className="text-2xl font-bold">{done ? "x" : "-"}</span>
          <span className={cn(done && "text-muted-foreground line-through decoration-foreground decoration-3")}><b className="block text-2xl">{text}</b><span className="text-lg">{note}</span></span>
        </button></li>
      ))}</ul>
      {onAdd && <form className="mt-6 flex gap-2" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; onAdd(String(new FormData(form).get("text"))); form.reset(); }}>
        <input name="text" required aria-label="New line" placeholder="Type a line" className="h-12 min-w-0 flex-1 border-2 border-input bg-background px-3 text-lg placeholder:text-muted-foreground" /><button className="h-12 bg-primary px-5 text-lg font-bold text-primary-foreground">Add</button>
      </form>}
    </div>
  );
}`,
};
