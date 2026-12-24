import { SITE_HEADER, type DesignKit } from "./kit";

export const brightShop: DesignKit = {
  look: "bright shop: pale ground, a huge heavy headline beside one large drawing of the product, then a full-width field in the accent where people build their order",
  subject: /\b(?:(?:web|online )?shops?|store|e-?commerce|sell(?:ing)?|products?|cart|checkout|flowers?|florist|coffee|tea|candles?|jewel(?:le)?ry|clothes|clothing|fashion|shoes?|gifts?|subscriptions?|ice cream|chocolate|bakery|merch|landing page)\b/gi,
  site: true,
  themes: [
    { light: ["#FFF6F6", "#FFFFFF", "#2A0F18", "#77505C", "#C4124F", "#FFFFFF"], fields: ["#FFD9CC", "#FFE9A8", "#FFC9D6", "#FFDFAE", "#D8EBC4"] },
    { light: ["#FFF8EC", "#FFFFFF", "#2A1406", "#73573F", "#B8400B", "#FFFFFF"], fields: ["#FFE0B8", "#FFD0BF", "#F6E79A", "#DDE8BF", "#FFC7CF"] },
    { light: ["#FBF4E6", "#FFFFFF", "#241A10", "#6A5A47", "#6B2A14", "#FFF3E0"], fields: ["#F7D9A8", "#F3BFA5", "#EFE3B5", "#E6CDB8", "#D6DDB0"] },
  ],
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
  sample: { about: "a small shop", topic: /\b(?:shop|store)/i, names: [] },
  code: `${SITE_HEADER}

// src/components/product-art.tsx: one drawing per product this shop sells
// Each stands on y 0 and goes up to y -100, x from -50 to 50: a loaf is a wide shape whose lowest edge is y 0.
// DRAW HERE: 3 to 6 entries: one strong outline each, then at most 3 details inside it, in colours that stand out on the pale fields.
// With real photos of the products: show those in ShopHero and Picker instead. With neither: the product's name in large type there.
// around(8, (angle) => <ellipse key={angle} cx="0" cy="-78" rx="9" ry="20" fill="#C4124F" transform={"rotate(" + angle + " 0 -50)"} />) repeats a shape around 0,-50.
export const around = (count: number, draw: (angle: number) => ReactNode, start = 0) => Array.from({ length: count }, (_, index) => draw((index * 360) / count + start));
export const ART: Record<string, ReactNode> = {};

// src/components/shop-hero.tsx
// The products as one large still life on a counter: x, y and scale of each place, back to front.
const PLACES = [[280, 500, 3.7], [105, 520, 2.3], [455, 520, 2.3], [195, 585, 2], [385, 590, 2.1], [290, 635, 1.6]];
// products: 4 to 6 names from ART, the largest first.
export function ShopHero({ title, text, action, products }: { title: string; text: string; action: string; products: string[] }) {
  return (
    <section className="mx-auto grid min-h-[700px] max-w-[1360px] items-center gap-5 px-5 md:grid-cols-[1.08fr_1fr] md:px-11">
      <div>
        <h1 className="text-[clamp(56px,8.6vw,132px)] leading-[0.9] font-bold tracking-[-0.045em] text-balance">{title}</h1>
        <p className="mt-7 mb-8 max-w-md text-[21px] text-muted-foreground">{text}</p>
        <a href="#pick" className="inline-grid h-16 place-items-center rounded-full bg-primary px-7 text-xl font-bold whitespace-nowrap text-primary-foreground transition duration-200 hover:scale-[1.03]">{action}</a>
      </div>
      <svg viewBox="0 90 560 570" aria-hidden="true" className="max-h-[640px] w-full">
        <rect y="455" width="560" height="205" rx="26" className="fill-field-2" />
        {products.slice(0, PLACES.length).map((name, index) => <g key={name} transform={"translate(" + PLACES[index][0] + " " + PLACES[index][1] + ") scale(" + PLACES[index][2] + ")"}>{ART[name]}</g>)}
      </svg>
    </section>
  );
}

// src/components/picker.tsx: the order is built here, in the accent field
type Item = { id: string; name: string; art: string; price: number };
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
                <svg viewBox="-60 -110 120 120" aria-hidden="true" className="mx-auto mb-2 h-32">{ART[art]}</svg>
                {name}<span className="block text-[15px] font-medium">{on ? "In your order" : "Add, $" + price}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-9 flex flex-wrap items-center justify-between gap-5 text-[25px] font-semibold tracking-tight">
          <span aria-live="polite">{picked.length ? picked.length + " picked, $" + total : "Pick at least one"}</span>
          {picked.length > 0 && <button onClick={() => onBuy(picked)} className="inline-flex h-[60px] items-center gap-2 rounded-full bg-primary-foreground px-8 text-[19px] font-bold whitespace-nowrap text-primary">Add to bag</button>}
        </div>
      </div>
    </section>
  );
}`,
};
