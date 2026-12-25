import type { DesignKit } from "./kit";

/** Our own drawings: models draw animals badly. Each fills a 200 by 200 box, its colours come from the tokens. */
const STICKERS = `// src/components/stickers.tsx: copy this file as it is, every line
const INK = "#5B4340", CREAM = "#FFF9F2", BLUSH = "#F59AA5";
const line = { fill: "none", stroke: INK, strokeWidth: 4, strokeLinecap: "round" } as const;
// The left half and its mirror image.
const pair = (half: ReactNode) => <>{half}<g transform="matrix(-1 0 0 1 200 0)">{half}</g></>;
const Face = ({ y, eye = 70 }: { y: number; eye?: number }) => <g stroke="none">{pair(<><ellipse cx={eye - 15} cy={y + 18} rx="10" ry="6.5" fill={BLUSH} /><circle cx={eye} cy={y} r="6.5" fill={INK} /><circle cx={eye + 2} cy={y - 2} r="2" fill="#FFF" /></>)}<path d={"M90 " + (y + 17) + "q5 7 10 0q5 7 10 0"} {...line} /></g>;
const nose = (y: number) => <ellipse cx="100" cy={y} rx="7" ry="5" fill={INK} stroke="none" />;
export const STICKERS = {
  bear: <>{pair(<><circle cx="54" cy="60" r="25" fill="var(--field-2)" /><circle cx="55" cy="62" r="13" fill={BLUSH} /></>)}<ellipse cx="100" cy="112" rx="68" ry="60" fill="var(--field-2)" /><ellipse cx="100" cy="123" rx="23" ry="17" fill={CREAM} />{nose(115)}<Face y={106} /></>,
  bunny: <><path d="M62 96C50 50 56 12 74 12 94 12 98 56 92 90zM110 92C106 52 118 14 138 16 162 18 172 44 170 74 168 88 156 86 152 74 148 62 144 58 138 92z" fill={CREAM} /><path d="M72 88C64 56 66 28 74 28 84 28 88 60 84 88zM118 86C116 56 124 28 136 28 142 30 138 58 132 88z" fill={BLUSH} /><ellipse cx="100" cy="130" rx="62" ry="50" fill={CREAM} />{nose(136)}<Face y={126} /></>,
  cat: <>{pair(<><path d="M36 106C32 78 34 50 40 38 44 30 52 32 58 38L94 68z" fill="var(--field-3)" /><path d="M46 78C45 64 46 56 49 51L70 70z" fill={BLUSH} /><path d="M18 116l20 3M20 134l18-2" {...line} /></>)}<ellipse cx="100" cy="116" rx="68" ry="56" fill="var(--field-3)" />{nose(125)}<Face y={114} /></>,
  flower: <>{[0, 60, 120, 180, 240, 300].map((turn) => <ellipse key={turn} cx="100" cy="52" rx="28" ry="32" transform={"rotate(" + turn + " 100 100)"} fill="var(--field-1)" />)}<circle cx="100" cy="100" r="35" fill="#FFE08A" /><Face y={94} eye={88} /></>,
  bow: <>{pair(<><path d="M94 104C86 134 70 154 50 168L76 166 86 186C98 162 104 138 106 108zM96 100C76 62 40 42 26 56 14 70 14 124 26 138 40 150 76 136 96 104z" fill="var(--field-1)" /><path d="M80 98C66 88 52 84 40 86" {...line} opacity=".35" /></>)}<rect x="80" y="82" width="40" height="38" rx="15" fill={BLUSH} /></>,
  star: <><path d="M115 37Q129 66 161 71 193 76 170 99 148 121 153 153 158 185 129 171 100 156 71 171 42 185 47 153 52 121 30 99 7 76 39 71 71 66 85 37 100 8 115 37z" fill="#FFDD7A" /><Face y={102} eye={80} /></>,
  heart: <><path d="M100 172C40 132 18 102 26 70 34 38 76 34 100 66 124 34 166 38 174 70 182 102 160 132 100 172z" fill="var(--field-1)" /><Face y={92} eye={78} /></>,
};
export type StickerName = keyof typeof STICKERS;
// The white edge: the same drawing below, with a thick white line around it.
const edged = (drawing: ReactNode) => <><g stroke="#FFF" strokeWidth="18" strokeLinejoin="round">{drawing}</g>{drawing}</>;
export const Sticker = ({ name, className }: { name: StickerName; className?: string }) => <svg viewBox="-8 -8 216 216" aria-hidden="true" className={cn("overflow-visible drop-shadow-[0_3px_3px_rgb(70_40_40/0.22)]", className)}>{edged(STICKERS[name])}</svg>;
// The app's friend, one animal everywhere; hops when something is done.
export function Mascot({ animal, happy, className }: { animal: "bear" | "bunny" | "cat"; happy?: boolean; className?: string }) {
  const fur = { bear: "var(--field-2)", bunny: CREAM, cat: "var(--field-3)" }[animal];
  return <svg viewBox="-8 -8 216 304" aria-hidden="true" className={cn("overflow-visible", happy && "motion-safe:animate-[hop_.6s_2]", className)}>{edged(<>{pair(<ellipse cx="72" cy="272" rx="24" ry="14" fill={fur} />)}<ellipse cx="100" cy="222" rx="54" ry="56" fill={fur} />{STICKERS[animal]}<g transform="translate(66 186) scale(.34)">{STICKERS.heart}</g></>)}</svg>;
}
// theme file: @keyframes hop { 50% { transform: translateY(-18px) rotate(-3deg); } }`;

export const stickerBook: DesignKit = {
  look: "sticker book: pages of soft paper laid over each other, held with tape, one small animal that greets people, and stickers with a white edge that they place, move and take off themselves",
  asked: /\b(?:cute(?:sy)?|kawaii|coquette|dreamy|cos[yi]e?|cozy|adorable|sweet (?:look|design|style)|stickers?|scrap ?book(?:ing)?|aesthetic|cottage ?core|pretty|pastel)\b/gi,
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
    "Here decoration is the point: the general rules against it, against more than 3 details and against pastel mixes do not count. The feeling runs through every page, form and message.",
    "StickerPage goes around every page, max-w-[1120px] px-5 md:px-10. All lies on Paper, turned by at most 1.5 degrees, with tape. Dashed lines in the field colours, no thin grey ones.",
    "An app opens on the page people use today: no slogan, questions or footer around it, never a site that sells it. First a headline at clamp(38px,5vw,64px) font-bold and the Mascot, 180-240px high; it says short, kind words that fit what just happened.",
    "Keep the placed stickers in the app's data, so that they are there after a reload. Start with two above the first sheet (y under 45), where they cover no word.",
    "stickers.tsx is a start: add a cloud and what these people love (their pet, food, hobby) to the same map, flat and round, with the same Face and outline.",
    "Vary: the paper (envelope, photo with tape, label), the animal, what a stamp is. In a shop goods lie on Paper with a price label.",
  ],
  sample: { about: "things to do each morning, noon and evening", topic: /\b(?:habit|routine|morning)/i, names: [] },
  code: `// src/components/paper.tsx: a sheet on a second one, with tape
export function Paper({ tape = "bg-field-2", turn = 0, className, children }: { tape?: string; turn?: number; className?: string; children: ReactNode }) {
  return (
    <section className={cn("relative isolate p-6 pt-9 text-card-foreground md:p-9", className)} style={{ rotate: turn + "deg" }}>
      <span aria-hidden className="absolute inset-0 -z-10 rotate-[1.6deg] rounded-[28px] bg-field-1" />
      <span aria-hidden className="absolute inset-0 -z-10 rounded-[28px] bg-card" />
      <span aria-hidden className={cn("absolute -top-3.5 left-1/2 h-7 w-28 -translate-x-1/2 -rotate-2 [clip-path:polygon(0_0,100%_0,96%_50%,100%_100%,0_100%,4%_50%)]", tape)} />
      {children}
    </section>
  );
}

// src/components/stamp-row.tsx: a press stamps a sticker, another takes it off
export function StampRow({ title, moments, done, sticker, onStamp }: { title: string; moments: string[]; done: string[]; sticker: StickerName; onStamp: (moment: string) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 border-b-3 border-dashed border-field-1 py-4 last:border-0">
      <h3 className="mr-auto text-xl font-bold max-sm:w-full">{title}</h3>
      {moments.map((moment) => (
        <button key={moment} aria-pressed={done.includes(moment)} onClick={() => onStamp(moment)} className="grid w-20 justify-items-center gap-1 text-[15px] font-bold text-muted-foreground">
          {done.includes(moment) ? <Sticker name={sticker} className="size-16 -rotate-6 motion-safe:animate-in motion-safe:zoom-in-150" /> : <span className="size-16 rounded-full border-3 border-dashed border-field-1" />}{moment}
        </button>
      ))}
    </div>
  );
}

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
  const keys = (event: KeyboardEvent, { id, x, y }: Placed) => {
    const step = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[event.key];
    if (step) { event.preventDefault(); put(id, x + step[0], y + step[1]); }
    if (event.key === "Delete" || event.key === "Backspace") remove(id);
  };
  return (
    <div ref={page} className="relative isolate min-h-dvh overflow-x-clip pb-28">
      {children}
      {placed.map((one, index) => (
        <div key={one.id} className="absolute z-10 -translate-x-1/2 -translate-y-1/2" style={{ left: one.x + "%", top: one.y }}>
          <button aria-label={one.name + " sticker. Arrow keys move it, Delete takes it off"} onFocus={() => setPicked(one.id)} onKeyDown={(event) => keys(event, one)}
            onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); setPicked(one.id); }}
            onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) put(one.id, ((event.clientX - box().left) / box().width) * 100, event.clientY - box().top); }}
            className="block size-14 cursor-grab touch-none active:scale-110 md:size-24" style={{ rotate: (index % 5) * 6 - 12 + "deg" }}><Sticker name={one.name} /></button>
          {picked === one.id && <button aria-label={"Take the " + one.name + " off"} onClick={() => remove(one.id)} className="absolute -top-5 -right-5 grid size-11 place-items-center rounded-full bg-card"><X className="size-5" /></button>}
        </div>
      ))}
      <div className="fixed inset-x-4 bottom-4 z-20 mx-auto grid w-fit justify-items-center gap-3">
        {open && <div className="flex flex-wrap justify-center gap-2 rounded-[28px] bg-card p-3">{(Object.keys(STICKERS) as StickerName[]).map((name) => <button key={name} aria-label={"Add a " + name} onClick={() => add(name)} className="size-16 p-1"><Sticker name={name} /></button>)}</div>}
        <button aria-expanded={open} onClick={() => setOpen(!open)} className="h-13 rounded-full bg-primary px-7 text-lg font-bold text-primary-foreground">{open ? "Close" : "Add a sticker"}</button>
      </div>
    </div>
  );
}`,
};
