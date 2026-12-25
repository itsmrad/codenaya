import type { DesignKit } from "./kit";

/** Our own drawings: models draw animals badly. Each fills a 200 by 200 box, its colours come from the tokens. */
const STICKERS = `// src/components/stickers.tsx: copy this file as it is, every line
const INK = "#5B4340", CREAM = "#FFEFE0", BLUSH = "#F59AA5";
const ONE = "var(--field-1)", TWO = "var(--field-2)", THREE = "var(--field-3)";
const line = { fill: "none", stroke: INK, strokeWidth: 4, strokeLinecap: "round" } as const;
const oval = (cx: number, cy: number, rx: number, ry: number, fill: string) => <ellipse {...{ cx, cy, rx, ry, fill }} />;
// The left half and its mirror image.
const pair = (half: ReactNode) => <>{half}<g transform="matrix(-1 0 0 1 200 0)">{half}</g></>;
const Face = ({ y, eye = 70, nose }: { y: number; eye?: number; nose?: number }) => <g stroke="none">{pair(<>{oval(eye - 15, y + 18, 10, 6.5, BLUSH)}{oval(eye, y, 6.5, 6.5, INK)}{oval(eye + 2, y - 2, 2, 2, "#FFF")}</>)}<path d={"M90 " + (y + 17) + "q5 7 10 0q5 7 10 0"} {...line} />{nose && oval(100, nose, 7, 5, INK)}</g>;
export const STICKERS = {
  bear: <>{pair(<>{oval(54, 60, 25, 25, TWO)}{oval(55, 62, 13, 13, BLUSH)}</>)}{oval(100, 112, 68, 60, TWO)}{oval(100, 123, 23, 17, CREAM)}<Face y={106} nose={115} /></>,
  bunny: <>{pair(<g transform="rotate(-8 70 60)">{oval(70, 60, 21, 50, CREAM)}{oval(70, 62, 10, 34, BLUSH)}</g>)}{oval(100, 130, 62, 50, CREAM)}<Face y={126} nose={136} /></>,
  cat: <>{pair(<><path d="M36 106C32 78 34 50 40 38 44 30 52 32 58 38L94 68z" fill={THREE} /><path d="M46 78C45 64 46 56 49 51L70 70z" fill={BLUSH} /><path d="M18 116l20 3M20 134l18-2" {...line} /></>)}{oval(100, 116, 68, 56, THREE)}<Face y={114} nose={125} /></>,
  flower: <>{[0, 60, 120, 180, 240, 300].map((turn) => <ellipse key={turn} cx="100" cy="52" rx="28" ry="32" transform={"rotate(" + turn + " 100 100)"} fill={ONE} />)}{oval(100, 100, 35, 35, "#FFE08A")}<Face y={94} eye={88} /></>,
  bow: <>{pair(<><path d="M94 104C86 134 70 154 50 168L76 166 86 186C98 162 104 138 106 108zM96 100C76 62 40 42 26 56 14 70 14 124 26 138 40 150 76 136 96 104z" fill={ONE} /></>)}<rect x="80" y="82" width="40" height="38" rx="15" fill={BLUSH} /></>,
  star: <><path d="M115 37Q129 66 161 71 193 76 170 99 148 121 153 153 158 185 129 171 100 156 71 171 42 185 47 153 52 121 30 99 7 76 39 71 71 66 85 37 100 8 115 37z" fill="#FFDD7A" /><Face y={102} eye={80} /></>,
  heart: <><path d="M100 172C40 132 18 102 26 70 34 38 76 34 100 66 124 34 166 38 174 70 182 102 160 132 100 172z" fill={ONE} /><Face y={92} eye={78} /></>,
};
export type StickerName = keyof typeof STICKERS;
// The white edge: the same drawing below, with a thick white line.
const edged = (drawing: ReactNode) => <><g stroke="#FFF" strokeWidth="18" strokeLinejoin="round">{drawing}</g>{drawing}</>;
export const Sticker = ({ name, className }: { name: StickerName; className?: string }) => <svg viewBox="-12 -12 224 224" aria-hidden="true" className={cn("size-full drop-shadow-md", className)}>{edged(STICKERS[name])}</svg>;
// The app's friend, one animal everywhere.
export function Mascot({ animal, className }: { animal: "bear" | "bunny" | "cat"; className?: string }) {
  const fur = { bear: TWO, bunny: CREAM, cat: THREE }[animal];
  return <svg viewBox="-12 -12 224 312" aria-hidden="true" className={cn("drop-shadow-md", className)}>{edged(<>{pair(oval(72, 272, 24, 14, fur))}{oval(100, 222, 54, 56, fur)}{STICKERS[animal]}<g transform="translate(66 186) scale(.34)">{STICKERS.heart}</g></>)}</svg>;
}`;

export const stickerBook: DesignKit = {
  look: "sticker book: for people who like it cute and cosy, soft paper held with tape, one small animal, and stickers with a white edge that people place, move and take off",
  asked: /\b(?:cute(?:sy)?|kawaii|coquette|dreamy|cos[yi]e?|cozy|adorable|sweet (?:look|design|style)|stickers?|scrap ?book(?:ing)?|cottage ?core|pretty(?=\s*(?:$|[,.;:!?)]|(?:and|but|for|with|in|look|design|style|colou?rs?)\b))|pastel)\b/gi,
  subject: /\b(?:scrap ?books?|stickers?|bucket list|wish ?list|bullet journal|gratitude)\b/gi,
  site: true,
  drawings: [{ code: STICKERS }],
  themes: [
    { light: ["#FCEBE6", "#FFFAF6", "#4A2A2C", "#76504F", "#A34A58", "#FFFFFF"], dark: ["#2A2122", "#352A2B", "#F3E4E1", "#C9AFAD", "#E3A0A8", "#2F1518"], fields: ["#F7BCC4", "#EBC3A0", "#F6D9A8", "#CFE3D6"], dimFields: ["#BE8D95", "#B8977C", "#BFA67C", "#94A99C"] },
    { light: ["#F7EFDF", "#FFFCF5", "#43321F", "#6E5A43", "#8F5A2B", "#FFFFFF"], dark: ["#27211A", "#332B22", "#F1E7D7", "#C6B59E", "#E0B07C", "#2B1A08"], fields: ["#F3C7A6", "#DDB892", "#F5DC9A", "#D3DDB8"], dimFields: ["#BB967A", "#AE9071", "#BDA873", "#9CA684"] },
  ],
  fonts: { heading: ["Grandstander", [600, 700, 800]], text: ["Nunito", [500, 600, 700, 800]] },
  radius: "1.75rem",
  rules: [
    "Here decoration is the point, on every page, form and message: the general rules against it and against pastel mixes do not count.",
    "StickerPage goes around every page, max-w-[1120px] px-5 md:px-10. All lies on Paper, turned by at most 1.5 degrees, with tape. A row: its name in text-xl font-bold, its Stamps, a dashed border-field-1 line below.",
    "An app opens on the page people use today: no slogan, questions or footer, never a site that sells it. First a headline at clamp(38px,5vw,64px) font-bold and the Mascot, 180-240px high, with short, kind words that fit what just happened.",
    "Keep the placed stickers in the app's data (`?? []` outside the store's selector): they are there after a reload. Start with two above the first sheet (y under 45), over no word.",
    "Add what these people love (their pet, food, hobby) to STICKERS, flat and round, with the same Face and outline.",
    "Vary: the paper (envelope, photo with tape, label), the animal, what a stamp is.",
  ],
  sample: { about: "things to do each morning, noon and evening", topic: /\b(?:habit|routine|morning)/i, names: [] },
  code: `// src/components/paper.tsx: a sheet on a second one, with tape
export function Paper({ tape = "bg-field-2", turn = 0, className, children }: { tape?: string; turn?: number; className?: string; children: ReactNode }) {
  return (
    <section className={cn("relative isolate p-6 pt-9 text-card-foreground md:p-9", className)} style={{ rotate: turn + "deg" }}>
      <span aria-hidden className="absolute inset-0 -z-10 rotate-[1.6deg] rounded-[28px] bg-field-1" />
      <span aria-hidden className="absolute inset-0 -z-10 rounded-[28px] bg-card" />
      <span aria-hidden className={cn("absolute -top-3.5 left-1/2 h-7 w-28 -translate-x-1/2 -rotate-2", tape)} />
      {children}
    </section>
  );
}

// src/components/stamp.tsx: pale until pressed; another press takes it off
export const Stamp = ({ label, done, sticker, onStamp }: { label: string; done: boolean; sticker: StickerName; onStamp: () => void }) => (
  <button aria-pressed={done} onClick={onStamp} className="grid w-20 justify-items-center gap-1 font-bold text-muted-foreground">
    <Sticker name={sticker} className={cn("size-16 rounded-full p-1", done ? "-rotate-6 ring-3 ring-primary" : "opacity-50")} />{label}
  </button>
);

// src/components/sticker-page.tsx: x in percent of the width, y in px from the top
export type Placed = { id: string; name: StickerName; x: number; y: number };
export function StickerPage({ placed, onChange, children }: { placed: Placed[]; onChange: (placed: Placed[]) => void; children: ReactNode }) {
  const page = useRef<HTMLDivElement>(null), [picked, setPicked] = useState(""), [open, setOpen] = useState(false);
  const box = () => page.current!.getBoundingClientRect();
  const within = (value: number, most: number) => Math.min(most, Math.max(0, value));
  const put = (id: string, x: number, y: number) => onChange(placed.map((one) => (one.id === id ? { ...one, x: within(x, 100), y: within(y, box().height) } : one)));
  const remove = (id: string) => onChange(placed.filter((one) => one.id !== id));
  const add = (name: StickerName) => {
    const id = crypto.randomUUID();
    onChange([...placed, { id, name, x: 50, y: within(innerHeight / 2 - box().top, box().height) }]);
    setPicked(id); setOpen(false);
  };
  const keys = (e: KeyboardEvent, { id, x, y }: Placed) => {
    const step = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
    if (step) { e.preventDefault(); put(id, x + step[0], y + step[1]); }
    if (e.key === "Delete" || e.key === "Backspace") remove(id);
  };
  return (
    <div ref={page} className="relative isolate min-h-dvh overflow-x-clip pb-10">
      <div className="relative z-20 mx-auto grid w-fit justify-items-center gap-3 px-4 pt-4">
        <button aria-expanded={open} onClick={() => setOpen(!open)} className="h-11 rounded-full bg-primary px-6 font-bold text-primary-foreground">{open ? "Close" : "Add a sticker"}</button>
        {open && <div className="flex flex-wrap justify-center gap-2 rounded-[28px] bg-card p-3">{(Object.keys(STICKERS) as StickerName[]).map((name) => <button key={name} aria-label={"Add a " + name} onClick={() => add(name)} className="size-16 p-1"><Sticker name={name} /></button>)}</div>}
      </div>
      {children}
      {placed.map((one, index) => (
        <div key={one.id} className="absolute z-10 -translate-x-1/2 -translate-y-1/2" style={{ left: one.x + "%", top: one.y }}>
          <button aria-label={one.name + " sticker. Arrow keys move it, Delete takes it off"} onFocus={() => setPicked(one.id)} onKeyDown={(e) => keys(e, one)}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setPicked(one.id); }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) put(one.id, ((e.clientX - box().left) / box().width) * 100, e.clientY - box().top); }}
            className="block size-14 cursor-grab touch-none active:scale-110 md:size-24" style={{ rotate: (index % 5) * 6 - 12 + "deg" }}><Sticker name={one.name} /></button>
          {picked === one.id && <button aria-label={"Take the " + one.name + " off"} onClick={() => remove(one.id)} className="absolute -top-5 -right-5 grid size-11 place-items-center rounded-full bg-card"><X className="size-5" /></button>}
        </div>
      ))}
    </div>
  );
}`,
};
