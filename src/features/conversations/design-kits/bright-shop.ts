import type { DesignKit } from "./kit";

export const brightShop: DesignKit = {
  look: "bright shop: pale ground, a huge heavy headline beside one large drawing of the product, then a full-width field in the accent where people build their order",
  subject: /\b(?:(?:web|online )?shops?|store|e-?commerce|sell(?:ing)?|products?|cart|checkout|flowers?|florist|coffee|tea|candles?|jewel(?:le)?ry|clothes|clothing|fashion|shoes?|gifts?|subscriptions?|ice cream|chocolate|bakery|merch|landing page)\b/gi,
  theme: {
    fits: "things people buy as a treat",
    light: ["#FFF6F6", "#FFFFFF", "#2A0F18", "#77505C", "#C4124F", "#FFFFFF"],
    dark: ["#1E0A11", "#33141F", "#FFEDF0", "#DBAAB6", "#FF8FB0", "#2A0F18"],
    fields: ["#FFD9CC", "#FFE9A8", "#FFC9D6", "#FFDFAE", "#D8EBC4"],
  },
  modes: "one",
  fonts: { heading: ["Bricolage Grotesque", [400, 500, 600, 700, 800]] },
  radius: "1.625rem",
  rules: [
    "First screen: two halves, min-h-[700px]. The h1 is clamp(56px,8.6vw,132px) font-bold leading-[0.9] tracking-[-0.045em], one short sentence; one line of plain text; one 64px pill button that names the thing and its price.",
    "The drawing is as tall as the screen half, flat, made of the shop's own products in 6-8 colours.",
    "Second screen: bg-primary from edge to edge, py-20. The product tiles stand in it, each in its own pale field, the picked ones ringed; the running total and the buy button below.",
    "Then ruled rows (3px lines) for how it works. No review quotes, logos or numbers you do not have.",
    "Vary: what is drawn, which side it stands on, the accent, and how people pick (tiles, a shelf, a box that fills up).",
  ],
  sample: "a flower shop",
  code: `// src/components/product-art.tsx: one drawing per product, around 0,0
const around = (count: number, draw: (angle: number) => ReactNode, start = 0) => Array.from({ length: count }, (_, index) => draw((index * 360) / count + start));
export const ART = {
  poppy: <>{around(5, (angle) => <ellipse key={angle} cy="-25" rx="25" ry="29" fill="#F0472B" transform={"rotate(" + angle + ")"} />)}<circle r="15" fill="#2A0F18" /></>,
  daisy: <>{around(12, (angle) => <ellipse key={angle} cy="-30" rx="9" ry="22" fill="#FFFFFF" transform={"rotate(" + angle + ")"} />)}<circle r="16" fill="#FFB31F" /></>,
  tulip: <><path d="M-30-34C-34 14-18 28 0 28s34-14 30-62L14-16 0-42-14-16z" fill="#E8336D" /><path d="M-14-16 0-42l14 26C14 6 8 20 0 28-8 20-14 6-14-16z" fill="#FF7FA3" /></>,
} satisfies Record<string, ReactNode>;
export type ArtName = keyof typeof ART;

// src/components/shop-hero.tsx
const BUNCH: [ArtName, number, number, number][] = [["daisy", 280, 80, 1.2], ["tulip", 160, 130, 1.4], ["tulip", 410, 140, 1.4], ["poppy", 280, 200, 1.8], ["daisy", 180, 270, 1.3], ["poppy", 390, 290, 1.4]];
export function ShopHero() {
  return (
    <section className="mx-auto grid min-h-[700px] max-w-[1360px] items-center gap-5 px-5 md:grid-cols-[1.08fr_1fr] md:px-11">
      <div>
        <h1 className="text-[clamp(56px,8.6vw,132px)] leading-[0.9] font-bold tracking-[-0.045em] text-balance">Flowers that grew this week.</h1>
        <p className="mt-7 mb-8 max-w-md text-[21px] text-muted-foreground">Cut on Tuesday, tied on Wednesday, on your table by Thursday.</p>
        <a href="#pick" className="inline-grid h-16 place-items-center rounded-full bg-primary px-7 text-xl font-bold whitespace-nowrap text-primary-foreground transition duration-200 hover:scale-[1.03]">Build a bouquet, $38</a>
      </div>
      <svg viewBox="0 0 560 660" aria-hidden="true" className="max-h-[690px] w-full">
        {BUNCH.map(([, x, y]) => <path key={x + "-" + y} d={"M" + x + " " + y + "Q280 390 280 540"} stroke="#2F7D4C" strokeWidth="8" fill="none" />)}
        {BUNCH.map(([name, x, y, scale]) => <g key={x + "-" + y} transform={"translate(" + x + " " + y + ") scale(" + scale + ")"}>{ART[name]}</g>)}
        <path d="M196 420h168l34 226H162z" fill="#FFB31F" /><path d="M196 420h168l7 46H189z" fill="#FF8A1F" />
      </svg>
    </section>
  );
}

// src/components/picker.tsx: the order is built here, in the accent field
type Item = { id: string; name: string; art: ArtName; price: number };
const TILES = ["bg-field-1", "bg-field-2", "bg-field-3", "bg-field-4", "bg-field-5"];
export function Picker({ title, items, onBuy }: { title: string; items: Item[]; onBuy: (ids: string[]) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const total = items.filter(({ id }) => picked.includes(id)).reduce((sum, { price }) => sum + price, 0);
  return (
    <section id="pick" className="bg-primary py-20 text-primary-foreground">
      <div className="mx-auto max-w-[1360px] px-5 md:px-11">
        <h2 className="mb-9 text-[clamp(38px,5vw,68px)] leading-[0.95] font-bold tracking-[-0.04em]">{title}</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          {items.map(({ id, name, art, price }, index) => {
            const on = picked.includes(id);
            return (
              <button key={id} aria-pressed={on} onClick={() => setPicked(on ? picked.filter((other) => other !== id) : [...picked, id])}
                className={cn("rounded-[26px] px-3 pt-6 pb-5 text-center font-semibold text-field-foreground transition duration-200 hover:-translate-y-1.5 aria-pressed:ring-5 aria-pressed:ring-primary-foreground", TILES[index % TILES.length])}>
                <svg viewBox="-60 -70 120 150" aria-hidden="true" className="mx-auto mb-2 h-32"><path d="M0 10V80" stroke="#2F7D4C" strokeWidth="7" />{ART[art]}</svg>
                {name}<span className="block text-[15px] font-medium">{on ? "In your order" : "Add, $" + price}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-9 flex flex-wrap items-center justify-between gap-5 text-[25px] font-semibold tracking-tight">
          <span aria-live="polite">{picked.length ? picked.length + " picked, $" + total : "Pick at least one"}</span>
          {picked.length > 0 && <button onClick={() => onBuy(picked)} className="h-[60px] rounded-full bg-primary-foreground px-8 text-[19px] font-bold whitespace-nowrap text-primary">Add to bag</button>}
        </div>
      </div>
    </section>
  );
}`,
};
