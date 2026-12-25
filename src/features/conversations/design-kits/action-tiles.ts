import type { DesignKit } from "./kit";

export const actionTiles: DesignKit = {
  look: "action tiles: the first screen is a wall of plain coloured tiles of different sizes from edge to edge, the largest holds the name, every other one is one real thing to do, with its answer already on it",
  asked: /\b(?:tiles|bento|colou?r blocks?|wall of)\b/gi,
  subject: /\b(?:kindergarten|playground|ice cream|food truck|bike|repairs?|venue|neighbou?rhood)\b/gi,
  site: "only",
  themes: [
    { light: ["#FFF9F0", "#FFFFFF", "#23180F", "#64533F", "#B23A12", "#FFFFFF"], dark: ["#1A1410", "#29201A", "#FBEDDD", "#C8B49E", "#FF9E6B", "#2A1206"], fields: ["#FFC54D", "#FF9E80", "#F4C2CF", "#D3DC96", "#F1DEBB"] },
    { light: ["#FDF5F5", "#FFFFFF", "#28161B", "#68505A", "#9E1F45", "#FFFFFF"], dark: ["#1C1316", "#2C2024", "#FAE8ED", "#CBB0B9", "#FF9DB8", "#2A0A16"], fields: ["#FFB0B9", "#FFD37A", "#F3C9A5", "#D9D3A6", "#E9D3DC"] },
  ],
  fonts: { heading: ["Outfit", [500, 600, 700, 800]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "1rem",
  rules: [
    "The wall fills the first screen. There is no top bar and no hero; the theme switch stands at the end of the page.",
    "The h1 in the first tile is the name, clamp(48px,8vw,128px) font-bold leading-[0.9]. Every other tile has a short label of 17px at the top and its answer in the heading face below: Open until six, Lentil soup $6, 14 Mill Lane.",
    "5 to 8 tiles, each does what it says when pressed: calls, opens the map, writes, or goes to its section. No tile only decorates, none has an icon but the small arrow.",
    "Below the wall: one Part for each tile that needs more, wide, on the plain ground, not in tiles again.",
    "Vary: the pattern of sizes, which tile is the loudest, whether one tile changes by the hour.",
  ],
  sample: { about: "a bicycle workshop", topic: /\b(?:bike|bicycle|cycl)/i, names: [] },
  code: `// src/components/tile-wall.tsx
type Tile = { label: string; answer: string; href: string };
// Beside and below the name, row by row: 5, 2+3, 4+8, 5+7. A last one alone fills its row.
const SPANS = ["md:col-span-5", "md:col-span-2", "md:col-span-3", "md:col-span-4", "md:col-span-8", "md:col-span-5", "md:col-span-7"];
const FIELDS = ["bg-field-3", "bg-field-4", "bg-field-2", "bg-field-5", "bg-field-1"];
export function TileWall({ name, line, tiles }: { name: string; line: string; tiles: Tile[] }) {
  return (
    <header className="grid min-h-dvh grid-cols-2 gap-2 p-2 md:auto-rows-[minmax(200px,1fr)] md:grid-cols-12">
      <div className="col-span-2 flex min-h-[46dvh] flex-col justify-between gap-10 rounded-2xl bg-primary p-5 text-primary-foreground md:col-span-7 md:row-span-2 md:p-9">
        <p className="max-w-[30ch] text-xl leading-snug font-medium">{line}</p>
        <h1 className="font-display text-[clamp(48px,8vw,128px)] leading-[0.9] font-bold tracking-[-0.04em] text-balance">{name}</h1>
      </div>
      {tiles.map(({ label, answer, href }, index) => {
        const span = SPANS[index % SPANS.length], small = /span-[23]$/.test(span);
        return (
          <a key={label} href={href} className={cn("group flex min-h-40 min-w-0 flex-col justify-between gap-6 rounded-2xl p-4 text-field-foreground transition-transform duration-200 hover:-translate-y-1 md:p-6", FIELDS[index % FIELDS.length], span, index === tiles.length - 1 && (tiles.length % 2 ? "max-md:col-span-2" : "md:col-span-12"))}>
            <span className="flex items-start justify-between gap-3 text-[17px] font-medium">{label}<ArrowUpRight aria-hidden className="size-5 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" /></span>
            <span className={cn("font-display leading-[1.02] font-semibold tracking-[-0.02em] text-balance hyphens-auto", small ? "text-2xl md:text-[28px]" : "text-2xl md:text-[clamp(30px,3.4vw,52px)]")}>{answer}</span>
          </a>
        );
      })}
    </header>
  );
}

// src/components/part.tsx: what one tile leads to
export function Part({ id, title, lines, children }: { id: string; title: string; lines?: { name: string; detail: string }[]; children?: ReactNode }) {
  return (
    <section id={id} className="mx-auto grid max-w-[1360px] grid-cols-1 gap-8 px-5 py-16 md:grid-cols-[5fr_7fr] md:px-9 md:py-24">
      <h2 className="font-display text-[clamp(36px,4.6vw,68px)] leading-[0.98] font-bold tracking-[-0.03em] text-balance">{title}</h2>
      <div className="text-xl leading-relaxed">
        {children}
        {lines && <dl className="border-t border-foreground">{lines.map(({ name, detail }) => <div key={name} className="flex justify-between gap-6 border-b border-border py-4"><dt className="font-semibold">{name}</dt><dd className="text-right">{detail}</dd></div>)}</dl>}
      </div>
    </section>
  );
}`,
};
