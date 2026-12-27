import type { DesignKit } from "./kit";

export const goodsShelf: DesignKit = {
  look: "goods shelf: a wall of flat colour cells without a gap, goods in unequal sizes, each with a huge price, its choice and a plus; the bag opens at the side",
  asked: /\b(?:(?:product|goods|shop|colou?rful|tight|gapless|unequal) (?:grid|wall|catalogue)|(?:grid|wall|catalogue) of (?:products|goods|things to buy|items to buy)|colou?r[- ]?block(?:ed|ing)?(?: shop| store| grid)?|no gaps|edge to edge|like a (?:supermarket|market) (?:shelf|flyer|leaflet)|big prices|concept store)\b/gi,
  subject: /\b(?:(?:online|web|net|plant|poster|print|skate(?:board)?|sneakers?|shoe|clothes|clothing|cosmetics|make-?up|skin ?care|beauty|design|gift|museum|merch|homeware|stationery|bike|pet|toy) ?(?:shop|store)|e-?commerce|street ?wear|(?:capsule|limited|clothing|merch|sneaker) drop|house ?plants for sale|sell(?:ing)? (?:my |our )?(?:products|goods|prints|clothes|plants|books|cosmetics)|product (?:catalogue|range|list)|cosmetics|sneakers|merch(?:andise)?)\b/gi,
  site: true,
  themes: [
    { light: ["#EDF1F4", "#FFFFFF", "#11161C", "#4C5762", "#B3202A", "#FFFFFF"], fields: ["#F6C324", "#F4856A", "#9CCBEE", "#CBDD84"] },
    { light: ["#F8E3E7", "#FFF8F9", "#260B14", "#6B414D", "#7D1433", "#FFFFFF"], fields: ["#F2718B", "#F9AE55", "#F6D6C4", "#BFD09B"] },
    { light: ["#E3E6DA", "#F8F9F3", "#171B12", "#4F5645", "#7A2B26", "#FFFFFF"], fields: ["#E9B63C", "#E08A5F", "#AFC59B", "#F1E2B8"] },
  ],
  modes: "one",
  fonts: { heading: ["Funnel Display", [500, 600, 700, 800]] },
  radius: "0rem",
  rules: [
    "Header: the name, the bag button flush in the right corner. Under it the h1, one clear sentence about what is sold, clamp(44px,7.4vw,116px), two lines, a long one four; no banner. The goods begin on the first screen.",
    "The wall runs from edge to edge, no gaps, no cards. On phones all cells are one row high.",
    "Price and name are the loudest things in a cell. No stars, badges or crossed-out prices.",
    "Below the wall: delivery and returns as rows of large type.",
    "Vary: what the choices are (colour, size, weight, paper or cloth), the ground colours.",
  ],
  sample: { about: "a shop with a dozen goods", topic: /\b(?:shop|store)/i, names: [] },
  code: `// src/components/use-bag.ts: colour only where the choice is one
export type Good = { id: string; name: string; kind: string; note: string; picture: ReactNode; choices: { name: string; price: number; colour?: string }[] };
// DRAW HERE: each picture: the whole good, filling its box, in card, field-foreground and currentColor (the part in the chosen colour), never a field colour. Or its photo, cut out.
export const money = (amount: number) => "$" + (amount % 1 ? amount.toFixed(2) : amount);
export function useBag(goods: Good[]) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  useEffect(() => setCounts(JSON.parse(localStorage.getItem("bag") ?? "{}")), []);
  const add = (key: string, by: number) => {
    const next = { ...counts, [key]: (counts[key] ?? 0) + by };
    setCounts(next);
    localStorage.setItem("bag", JSON.stringify(next));
  };
  const lines = goods.flatMap((good) => good.choices.map((choice) => ({ good, choice, key: good.id + choice.name, count: counts[good.id + choice.name] ?? 0 }))).filter(({ count }) => count > 0);
  return { lines, add, total: lines.reduce((sum, { count, choice }) => sum + count * choice.price, 0) };
}
type Bag = ReturnType<typeof useBag>;

// src/components/good-cell.tsx: type grows with the cell (cqw)
const SHAPES = { full: "col-span-2 md:col-span-4 md:row-span-2", big: "col-span-2 md:row-span-2", tall: "md:row-span-2", wide: "max-md:col-span-2", small: "" };
type Shape = keyof typeof SHAPES;
const GROUNDS = ["bg-field-1", "bg-field-2", "bg-field-3", "bg-field-4"];
export function GoodCell({ good, shape, ground, bag }: { good: Good; shape: Shape; ground: string; bag: Bag }) {
  const [picked, setPicked] = useState(0);
  const choice = good.choices[picked];
  const count = bag.lines.filter((line) => line.good.id === good.id).reduce((sum, line) => sum + line.count, 0);
  return (
    <li className={cn("group @container flex flex-col rounded-none border-r border-b border-border p-3 text-field-foreground md:p-6", SHAPES[shape], ground)}>
      <div className="flex w-full items-start justify-between gap-2">
        <p className="text-[clamp(34px,18cqw,112px)] leading-[0.85] font-extrabold tracking-[-0.04em]">{money(choice.price)}</p>
        <button onClick={() => bag.add(good.id + choice.name, 1)} aria-label={"Add " + good.name + ", " + choice.name} className="grid size-11 shrink-0 place-items-center rounded-full bg-field-foreground text-xl font-bold text-(--field-1) hover:scale-110 md:size-14">{count || <Plus className="size-6 stroke-3" />}</button>
      </div>
      <div className={cn("pointer-events-none relative -mt-1 mb-2 min-h-28 grow motion-safe:transition-transform motion-safe:group-hover:scale-105 [&>*]:absolute [&>*]:inset-0 [&>*]:size-full", shape === "tall" && "md:-mx-5 md:my-4")} style={{ color: choice.colour }}>{good.picture}</div>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <h3 className="max-w-md text-[clamp(20px,7.6cqw,48px)] leading-[1.05] font-bold">{good.name}{SHAPES[shape].includes("row") && <span className="mt-2 block font-sans text-lg leading-snug font-medium max-md:hidden">{good.note}</span>}</h3>
        <div role="group" aria-label={"Choice for " + good.name} className="-ml-2 flex">
          {good.choices.map(({ name, colour }, index) => (
            <button key={name} aria-pressed={index === picked} aria-label={name} onClick={() => setPicked(index)} className="group/one grid size-11 place-items-center text-lg font-semibold underline-offset-6 aria-pressed:underline aria-pressed:decoration-3">
              {colour ? <i className="size-7 rounded-full border-2 border-field-foreground outline-offset-2 outline-field-foreground group-aria-pressed/one:outline-3" style={{ background: colour }} /> : name}
            </button>
          ))}
        </div>
      </div>
    </li>
  );
}

// src/components/goods-wall.tsx: copy the patterns: any number of goods fills whole rows, no neighbours share a ground
const PATTERNS = ["", "full3", "big2 big3", "tall3 tall1 big0", "big0 tall3 small2 wide1", "big0 small3 small1 small2 small3"];
const cellsFor = (count: number, block = 0): { shape: Shape; ground: string }[] => {
  const take = count < 6 ? count : count === 6 || count === 8 ? 3 : 4;
  return count ? [...PATTERNS[take].split(" ").map((cell) => ({ shape: cell.slice(0, -1) as Shape, ground: GROUNDS[(Number(cell.slice(-1)) + block * 2) % 4] })), ...cellsFor(count - take, block + 1)] : [];
};
export function GoodsWall({ goods, bag }: { goods: Good[]; bag: Bag }) {
  const [kind, setKind] = useState("All"), [sort, setSort] = useState("Mixed");
  const of = (name: string) => goods.filter((good) => name === "All" || good.kind === name);
  const cost = (good: Good) => ({ Cheapest: 1, Dearest: -1 }[sort] ?? 0) * good.choices[0].price;
  const shown = of(kind).sort((a, b) => cost(a) - cost(b)), cells = cellsFor(shown.length);
  return (
    <section aria-label="Goods">
      <div className="sticky top-0 z-10 flex border-y border-border bg-background text-lg font-semibold">
        <div className="flex grow overflow-x-auto">{["All", ...new Set(goods.map((good) => good.kind))].map((name) => <button key={name} aria-pressed={kind === name} onClick={() => setKind(name)} className="h-16 border-r border-border px-5 whitespace-nowrap hover:bg-secondary aria-pressed:bg-foreground aria-pressed:text-background md:px-7">{name} {of(name).length}</button>)}</div>
        <select aria-label="Sort" value={sort} onChange={(event) => setSort(event.target.value)} className="mx-3 bg-background md:mx-6">{["Mixed", "Cheapest", "Dearest"].map((name) => <option key={name}>{name}</option>)}</select>
      </div>
      <ul className="grid auto-rows-[minmax(274px,auto)] grid-flow-dense grid-cols-2 md:auto-rows-[minmax(340px,auto)] md:grid-cols-4">{shown.map((good, index) => <GoodCell key={good.id} good={good} {...cells[index]} bag={bag} />)}</ul>
    </section>
  );
}

// src/components/bag-side.tsx: the header's button and the bag it opens
export function BagSide({ bag, action, onOrder }: { bag: Bag; action: string; onOrder: () => void }) {
  const side = useRef<HTMLDialogElement>(null);
  const round = "grid size-11 place-items-center rounded-full border border-border hover:bg-secondary";
  return (
    <>
      <button aria-live="polite" onClick={() => side.current?.showModal()} className="flex h-18 items-center gap-3 rounded-none bg-primary px-5 text-xl font-bold text-primary-foreground md:px-8"><ShoppingBag className="size-6" />{bag.total ? money(bag.total) : "Bag"}</button>
      <dialog ref={side} aria-label="Bag" className="mr-0 ml-auto h-dvh max-h-none w-full max-w-[540px] bg-card text-lg text-foreground backdrop:bg-black/60 motion-safe:transition motion-safe:starting:translate-x-full">
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between p-5"><h2 className="text-4xl font-extrabold">Bag</h2><button onClick={() => side.current?.close()} aria-label="Close" className={round}><X className="size-5" /></button></div>
          <ul className="grow overflow-y-auto">{bag.lines.length ? bag.lines.map(({ good, choice, key, count }, index) => (
            <li key={key} className="flex border-t border-border">
              <div className={cn("w-28 shrink-0 p-2 text-field-foreground", GROUNDS[index % 4])} style={{ color: choice.colour }}>{good.picture}</div>
              <div className="grow p-4 font-bold"><p className="flex justify-between gap-3">{good.name}<span>{money(count * choice.price)}</span></p><p className="font-medium text-muted-foreground">{choice.name}</p>
                <div className="mt-2 flex items-center gap-4"><button aria-label={"One less " + good.name} onClick={() => bag.add(key, -1)} className={round}><Minus className="size-5" /></button>{count}<button aria-label={"One more " + good.name} onClick={() => bag.add(key, 1)} className={round}><Plus className="size-5" /></button></div>
              </div>
            </li>
          )) : <li className="p-5">Nothing in it yet. Press a plus on the wall.</li>}</ul>
          <div className="border-t border-border p-5"><p className="flex items-baseline justify-between">Total<b className="font-display text-5xl">{money(bag.total)}</b></p>{bag.total > 0 && <button onClick={onOrder} className="mt-5 h-16 w-full rounded-full bg-primary px-6 text-xl font-bold text-primary-foreground">{action}</button>}</div>
        </div>
      </dialog>
    </>
  );
}`,
};
