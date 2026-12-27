import { STYLE_THEMES } from "../design-style";
import type { DesignKit } from "./kit";

export const smallDrawings: DesignKit = {
  look: "small drawings: pale ground, one deep coloured panel with the thing of the moment drawn large, the rest of the week as small tiles with their own drawings, a check list beside it",
  asked: /\b(?:friendly|warm|hand-?drawn icons?)\b/gi,
  subject: /\b(?:recipes?|meals?|cook(?:ing|book)?|food|dinner|groceries|grocery|plants?|pets?|dogs?|cats?|family|kids?|babies|baby|chores?|household|wardrobe|outfits?|habits?|journal|diary|mood|skincare|beauty)\b/gi,
  themes: [
    STYLE_THEMES.raspberry,
    { light: ["#FFF7E8", "#FFFFFF", "#2A1606", "#71583F", "#B23A00", "#FFFFFF"], dark: ["#221204", "#35200E", "#FFF0DB", "#D8B896", "#FFA45C", "#2A1302"], fields: ["#FFC93C", "#FF8F70", "#BFDDA0"] },
    { light: ["#FFF9E3", "#FFFFFF", "#221A05", "#665B3B", "#221A05", "#FFD44A"], dark: ["#191405", "#2A230F", "#FFF5D1", "#C9BC8E", "#FFD44A", "#221A05"], fields: ["#FFD44A", "#FF9A76", "#F5B7C8"] },
  ],
  fonts: { heading: ["Gabarito", [400, 500, 600, 700, 800]] },
  radius: "0.9375rem",
  rules: [
    "Page: top bar, no sidebar, max-w-[1360px] px-5 md:px-11; a wide column and a 340px one, gap-6.",
    "The panel is rounded-[34px] bg-primary, about 400px high: label, h1 at clamp(42px,5vw,70px) font-extrabold leading-[0.95], one plain fact, one button in the inverse colours, the drawing at 340px on the right. It opens with the next thing still to do, never with one that is done.",
    "Tiles are rounded-3xl bg-card with a drawing, no border or shadow. The check list has 28px boxes and 18px text.",
    "Drawings: seen from above or straight on, a 200 by 200 box, one outline first, at most 3 details inside it, circles, ellipses and short paths, repeated around a centre with ring(). At least five different ones, one per kind of item, in one file.",
    "Vary: the panel's colour and side, tiles as a row, a grid or a week strip.",
  ],
  sample: { about: "a week of things to do", topic: /\b(?:week)/i, names: [] },
  code: `// src/components/drawings.tsx: one drawing per kind of item
export const ring = (count: number, radius: number, draw: (x: number, y: number, angle: number, key: number) => ReactNode) =>
  Array.from({ length: count }, (_, key) => { const turn = (key / count) * Math.PI * 2; return draw(100 + radius * Math.cos(turn), 100 + radius * Math.sin(turn), (turn * 180) / Math.PI, key); });
// DRAW HERE: at least five, one per kind of item in this app, each one outline and at most 3 details inside it (circle, ellipse, short path)
// in a 200 by 200 box around 100,100. Colours var(--field-1) to var(--field-3), white and one dark tone.
// ring(7, 40, (x, y, angle, key) => <circle key={key} cx={x} cy={y} r="12" fill="var(--field-1)" />) repeats a shape around the centre.
const DRAWINGS: Record<string, ReactNode> = {};
export function Drawing({ name, className }: { name: string; className?: string }) {
  return <svg viewBox="0 0 200 200" aria-hidden="true" className={className}><circle cx="100" cy="100" r="96" className="fill-secondary" />{DRAWINGS[name]}</svg>;
}

// src/components/now-panel.tsx
export function NowPanel({ when, title, fact, action, drawing, onAction }: { when: string; title: string; fact: string; action: string; drawing: string; onAction: () => void }) {
  return (
    <section className="grid items-center gap-6 overflow-hidden rounded-[34px] bg-primary p-7 text-primary-foreground md:grid-cols-[1fr_340px] md:p-10">
      <div>
        <p className="text-lg font-medium">{when}</p>
        <h1 className="mt-3 mb-5 text-[clamp(42px,5vw,70px)] leading-[0.95] font-extrabold tracking-[-0.04em] text-balance">{title}</h1>
        <p className="text-lg font-medium">{fact}</p>
        <button onClick={onAction} className="mt-6 inline-flex h-12 items-center gap-2 rounded-[15px] bg-primary-foreground px-6 font-semibold whitespace-nowrap text-primary">{action}</button>
      </div>
      <Drawing name={drawing} className="w-full max-md:mx-auto max-md:max-w-72" />
    </section>
  );
}

// src/components/tile-row.tsx: pressing a tile puts it in the panel
export function TileRow({ items, picked, onPick }: { items: { id: string; label: string; title: string; drawing: string }[]; picked: string; onPick: (id: string) => void }) {
  return (
    <div className={cn("mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3", items.length > 6 ? "lg:grid-cols-4" : "lg:grid-cols-6")}>
      {items.map(({ id, label, title, drawing }) => (
        <button key={id} aria-pressed={picked === id} onClick={() => onPick(id)} className="group rounded-3xl bg-card px-3 pt-4 pb-5 text-center transition duration-200 hover:-translate-y-1 aria-pressed:ring-3 aria-pressed:ring-primary">
          <span className="text-[15px] font-semibold text-muted-foreground">{label}</span>
          <Drawing name={drawing} className="mt-2 aspect-square size-auto w-full transition duration-500 group-hover:rotate-12" />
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
        <input value={name} onChange={(event) => setName(event.target.value)} aria-label="Add an item" placeholder="Add an item" className="h-12 min-w-0 flex-1 rounded-[15px] border border-input bg-secondary px-4 placeholder:text-muted-foreground" />
        <Button className="h-12 rounded-[15px] px-5">Add</Button>
      </form>
    </aside>
  );
}`,
};
