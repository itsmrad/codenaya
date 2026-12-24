import { STYLE_THEMES } from "../design-style";
import type { DesignKit } from "./kit";

export const smallDrawings: DesignKit = {
  look: "small drawings: blush ground, one deep raspberry panel with the thing of the moment drawn large, the rest of the week as small tiles with their own drawings, a check list beside it",
  asked: /\b(?:cute|friendly|cosy|cozy|warm|soft|playful|hand-?drawn icons?)\b/gi,
  subject: /\b(?:recipes?|meals?|cook(?:ing|book)?|food|dinner|groceries|grocery|plants?|pets?|dogs?|cats?|family|kids?|babies|baby|chores?|household|wardrobe|outfits?|habits?|journal|mood|skincare|beauty)\b/gi,
  theme: STYLE_THEMES.raspberry,
  fonts: { heading: ["Gabarito", [400, 500, 600, 700, 800]] },
  radius: "0.9375rem",
  rules: [
    "Page: top bar, no sidebar, max-w-[1360px] px-5 md:px-11; a wide column and a 340px one, gap-6.",
    "The panel is rounded-[34px] bg-primary, about 400px high: label, h1 at clamp(42px,5vw,70px) font-extrabold leading-[0.95], one plain fact, one button in the inverse colours, the drawing at 340px on the right.",
    "Tiles are rounded-3xl bg-card with a drawing, no border or shadow. The check list has 28px boxes and 18px text.",
    "Drawings: seen from above or straight on, a 200 by 200 box, 3-5 flat colours, circles, ellipses and short paths, repeated around a centre with ring(). At least five different ones, one per kind of item, in one file.",
    "Vary: what is drawn (plates, leaves, pets, shoes), the panel's colour and side, tiles as a row, a grid or a week strip.",
  ],
  sample: "dinners for a week",
  code: `// src/components/drawings.tsx: one drawing per kind of item
const ring = (count: number, radius: number, draw: (x: number, y: number, angle: number, key: number) => ReactNode) =>
  Array.from({ length: count }, (_, key) => { const turn = (key / count) * Math.PI * 2; return draw(100 + radius * Math.cos(turn), 100 + radius * Math.sin(turn), (turn * 180) / Math.PI, key); });
const DRAWINGS = {
  tomato: <><circle cx="100" cy="100" r="62" fill="#E8432D" />{ring(7, 40, (x, y, _, key) => <g key={key}><circle cx={x} cy={y} r="15" fill="#FF8A6B" /><circle cx={x} cy={y} r="6" fill="#FFD9A0" /></g>)}{ring(3, 12, (x, y, angle, key) => <ellipse key={key} cx={x} cy={y} rx="15" ry="7" fill="#2E7D4F" transform={"rotate(" + angle + " " + x + " " + y + ")"} />)}</>,
  egg: <><circle cx="100" cy="100" r="62" fill="#C8D96F" />{ring(9, 44, (x, y, angle, key) => <ellipse key={key} cx={x} cy={y} rx="19" ry="8" fill="#3E8E57" transform={"rotate(" + (angle + 50) + " " + x + " " + y + ")"} />)}<path d="M100 62c24-3 40 14 37 37s-15 38-38 37-37-17-36-39 14-32 37-35z" fill="#FFF9EC" /><circle cx="101" cy="99" r="18" fill="#FFB21F" /></>,
  noodles: <><circle cx="100" cy="100" r="62" fill="#F2A541" /><path d="M52 92c18-20 34 18 52 0s32 16 44-2M54 112c18-20 34 18 52 0s30 14 40 0" fill="none" stroke="#FFE9B0" strokeWidth="7" strokeLinecap="round" /><circle cx="126" cy="72" r="19" fill="#FFF9EC" /><circle cx="126" cy="72" r="10" fill="#FF8A1F" /></>,
} satisfies Record<string, ReactNode>;
export type DrawingName = keyof typeof DRAWINGS;
export function Drawing({ name, className }: { name: DrawingName; className?: string }) {
  return <svg viewBox="0 0 200 200" aria-hidden="true" className={className}><circle cx="100" cy="100" r="96" fill="#FFF9F2" /><circle cx="100" cy="100" r="78" fill="none" stroke="#F0DACB" strokeWidth="3" />{DRAWINGS[name]}</svg>;
}

// src/components/now-panel.tsx
export function NowPanel({ when, title, fact, action, drawing, onAction }: { when: string; title: string; fact: string; action: string; drawing: DrawingName; onAction: () => void }) {
  return (
    <section className="grid items-center gap-6 overflow-hidden rounded-[34px] bg-primary p-7 text-primary-foreground md:grid-cols-[1fr_340px] md:p-10">
      <div>
        <p className="text-lg font-medium">{when}</p>
        <h1 className="mt-3 mb-5 text-[clamp(42px,5vw,70px)] leading-[0.95] font-extrabold tracking-[-0.04em] text-balance">{title}</h1>
        <p className="text-lg font-medium">{fact}</p>
        <button onClick={onAction} className="mt-6 h-12 rounded-[15px] bg-primary-foreground px-6 font-semibold whitespace-nowrap text-primary">{action}</button>
      </div>
      <Drawing name={drawing} className="w-full max-md:mx-auto max-md:max-w-72" />
    </section>
  );
}

// src/components/tile-row.tsx: pressing a tile puts it in the panel
export function TileRow({ items, picked, onPick }: { items: { id: string; label: string; title: string; drawing: DrawingName }[]; picked: string; onPick: (id: string) => void }) {
  return (
    <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {items.map(({ id, label, title, drawing }) => (
        <button key={id} aria-pressed={picked === id} onClick={() => onPick(id)} className="group rounded-3xl bg-card px-3 pt-4 pb-5 text-center transition duration-200 hover:-translate-y-1 aria-pressed:ring-3 aria-pressed:ring-primary">
          <span className="text-[15px] font-semibold text-muted-foreground">{label}</span>
          <Drawing name={drawing} className="mt-2 w-full transition duration-500 group-hover:rotate-12" />
          <b className="mt-2.5 block text-[17px] leading-tight font-semibold">{title}</b>
        </button>
      ))}
    </div>
  );
}

// src/components/check-list.tsx
export function CheckList({ title, items, onToggle, onAdd }: { title: string; items: { id: string; name: string; amount: string; done: boolean }[]; onToggle: (id: string) => void; onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <aside className="rounded-[34px] bg-card p-7">
      <h2 className="text-[28px] font-bold tracking-tight">{title}</h2>
      <p className="mt-1 mb-3 text-muted-foreground">{items.filter(({ done }) => !done).length} left</p>
      {items.map(({ id, name: item, amount, done }) => (
        <label key={id} className="flex cursor-pointer items-center gap-3.5 border-b border-border py-3 text-lg font-medium">
          <input type="checkbox" checked={done} onChange={() => onToggle(id)} className="size-7 shrink-0 accent-primary" />
          <span className={done ? "text-muted-foreground line-through" : ""}>{item}</span><span className="ml-auto text-base text-muted-foreground">{amount}</span>
        </label>
      ))}
      <form className="mt-4 flex gap-2" onSubmit={(event) => { event.preventDefault(); if (name.trim()) onAdd(name.trim()); setName(""); }}>
        <input value={name} onChange={(event) => setName(event.target.value)} aria-label="Add an item" placeholder="Add an item" className="h-12 min-w-0 flex-1 rounded-[15px] bg-secondary px-4 placeholder:text-muted-foreground" />
        <Button className="h-12 rounded-[15px] px-5">Add</Button>
      </form>
    </aside>
  );
}`,
};
