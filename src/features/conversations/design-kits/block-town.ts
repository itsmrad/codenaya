import type { DesignKit } from "./kit";

export const blockTown: DesignKit = {
  look: "block town: a toy town of blocks seen from above at a slant fills the first screen, each block with three flat shades; every building is a door to one part, lifts when touched and opens its panel; the same blocks stand as bars in a chart",
  asked: /\b(?:isometric|iso (?:view|style|city)|voxels?|low[- ]?poly|(?:toy|miniature|tiny|mini|little|model) (?:town|city|village|world|houses?)|diorama|city[- ]?build(?:er|ing)|cube world|blocky|building blocks|(?:made|built) (?:of|from|out of) (?:blocks|cubes)|simcity[- ]like)\b/gi,
  subject: /\b(?:smart (?:city|village|town)|town (?:hall|centre|center|council)|village|neighbou?rhood|new (?:district|quarter)|housing (?:estate|project)|property develop\w*|industrial (?:park|estate)|business park|science park|campus|solar (?:village|park)|energy (?:island|village)|warehouses?|construction (?:site|company)|savings? (?:town|city)|toy bricks)\b/gi,
  site: true,
  themes: [
    { light: ["#BFE4F5", "#F7FCFF", "#13293D", "#3D5468", "#B3261E", "#FFFFFF"], dark: ["#0F1F2E", "#1B3042", "#EAF4FA", "#A9BECD", "#FF9A8A", "#2B0A07"], fields: ["#8CCB62", "#FFCB3D", "#FF8D70", "#5BA7DB"] },
    { light: ["#F9C6BC", "#FFF6F3", "#2E1518", "#6A4347", "#8A1C3B", "#FFF1EE"], dark: ["#24131A", "#372029", "#FBE6E3", "#D3B0B2", "#FFB3A6", "#2E0C10"], fields: ["#B9CF6B", "#FFD35C", "#EE7A5E", "#8CC7DD"] },
    { light: ["#FFD766", "#FFF9E3", "#2B1E08", "#614A1D", "#99241A", "#FFF6DC"], dark: ["#1E1708", "#312714", "#FBEFCF", "#CDBB8E", "#FFC44D", "#281B02"], fields: ["#8FC96A", "#F28A55", "#FFF1C9", "#7EBFE3"] },
  ],
  fonts: { heading: ["Lilita One", [400]], text: ["Hanken Grotesk", [400, 500, 600, 700]] },
  radius: "0.75rem",
  rules: [
    "The town is the first screen, 11 by 11 steps on one slab: plots of 3 by 3 with streets of 1 between them, 5 to 8 named buildings, the rest park, water, trees. Name and h1 stand in the free corner top left.",
    "A building is 4 to 10 pieces, from back to front and low to high; each has its own outline: a tower, a hall with a roof, steps, a chimney. Trees and lamps are pieces too.",
    "fill-field-1 is grass, 4 water; walls and roofs mix the rest with fill-card, fill-primary, fill-foreground. No outlines, no shadows, nothing round.",
    "On phones the town runs off both edges, below it a row for each part: Model, name, line.",
    "Vary: the slab (island, roof, desk), what a building is (a service, a month, a room of a house), what the chart's bars carry on top.",
  ],
  sample: { about: "a small town and its services", topic: /\b(?:town|village|city)/i, names: [] },
  code: `// src/components/block.tsx: x runs down to the right, y down to the left, z up; a step is 40 wide
type Spot = [x: number, y: number, z: number];
export type Piece = { at: Spot; size: Spot; fill: string; roof?: boolean; windows?: boolean };
const flat = ([x, y, z]: Spot) => [(x - y) * 40, (x + y) * 20 - z * 40];
const face = (...corners: Spot[]) => "M" + corners.map(flat).join("L") + "Z";
const steps = (length: number) => Array.from({ length }, (_, index) => index + 0.28);
export function Block({ at: [x, y, z], size: [w, d, h], fill, roof, windows }: Piece) {
  const r = x + w, f = y + d, t = z + h, peak: Spot = [x + w / 2, y + d / 2, t];
  const left = roof ? face([x, f, z], [r, f, z], peak) : face([x, f, z], [r, f, z], [r, f, t], [x, f, t]);
  const right = roof ? face([r, y, z], [r, f, z], peak) : face([r, y, z], [r, f, z], [r, f, t], [r, y, t]);
  const panes = steps(Math.floor(h)).flatMap((i) => [
    ...steps(Math.floor(w)).map((j) => face([x + j, f, z + i], [x + j + 0.44, f, z + i], [x + j + 0.44, f, z + i + 0.5], [x + j, f, z + i + 0.5])),
    ...steps(Math.floor(d)).map((j) => face([r, y + j, z + i], [r, y + j + 0.44, z + i], [r, y + j + 0.44, z + i + 0.5], [r, y + j, z + i + 0.5])),
  ]);
  return (
    <g className={fill}>
      <path d={left + right + (roof ? "" : face([x, y, t], [r, y, t], [r, f, t], [x, f, t]))} />
      <path d={left} className="fill-black/10" /><path d={right} className="fill-black/30" />
      {windows && <path d={panes.join("")} className="fill-sidebar dark:fill-field-2" />}
    </g>
  );
}

// src/components/town.tsx: a building's pieces count from its own corner; without a name it is only scenery
export type Building = { id: string; at: [number, number]; pieces: Piece[]; name?: string; line?: string; text?: string; value?: string };
const BOX = [-450, -170, 900, 650];
const place = (x: number, y: number, box: number[]) => ({ left: ((x - box[0]) / box[2]) * 100 + "%", top: ((y - box[1]) / box[3]) * 100 + "%" });
const topOf = (pieces: Piece[]) => Math.min(...pieces.map(({ at: [x, y, z], size }) => (x + y) * 20 - (z + size[2]) * 40));
export function Town({ ground, buildings, open, onOpen }: { ground: Piece[]; buildings: Building[]; open?: Building; onOpen: (building: Building) => void }) {
  const [near, setNear] = useState<string>();
  const named = buildings.filter(({ name }) => name);
  return (
    <div className={cn("relative max-lg:-mx-[16%] motion-safe:transition-transform", open && "lg:-translate-x-1/16")}>
      <svg viewBox={BOX.join(" ")} aria-hidden className="block w-full overflow-visible">
        {ground.map((piece, index) => <Block key={index} {...piece} />)}
        {[...buildings].sort((a, b) => a.at[0] + a.at[1] - b.at[0] - b.at[1]).map((building) => (
          <g key={building.id} transform={"translate(" + flat([...building.at, 0]) + ")"}>
            <g onClick={() => building.name && onOpen(building)} onPointerEnter={() => setNear(building.id)} onPointerLeave={() => setNear(undefined)} className={cn("motion-safe:transition-transform", building.name && "cursor-pointer", building.name && [near, open?.id].includes(building.id) && "-translate-y-5")}>
              {building.pieces.map((piece, index) => <Block key={index} {...piece} />)}
            </g>
          </g>
        ))}
      </svg>
      {named.map((building) => (
        <button key={building.id} onClick={() => onOpen(building)} onFocus={() => setNear(building.id)} onBlur={() => setNear(undefined)} onPointerEnter={() => setNear(building.id)} onPointerLeave={() => setNear(undefined)} style={place((building.at[0] - building.at[1]) * 40, (building.at[0] + building.at[1]) * 20 + topOf(building.pieces), BOX)} className="absolute h-11 -translate-x-1/2 -translate-y-[125%] rounded-lg bg-card px-3.5 text-lg font-semibold whitespace-nowrap after:absolute after:top-full after:left-1/2 after:h-6 after:w-1 after:bg-card hover:bg-primary hover:text-primary-foreground max-lg:hidden">{building.name}</button>
      ))}
    </div>
  );
}
export const Model = ({ building }: { building: Building }) => <svg viewBox={"-125 " + topOf(building.pieces) + " 250 " + (125 - topOf(building.pieces))} aria-hidden className="size-full">{building.pieces.map((piece, index) => <Block key={index} {...piece} />)}</svg>;

// src/components/building-panel.tsx
export function BuildingPanel({ building, action, onClose }: { building: Building; action: { href: string; label: string }; onClose: () => void }) {
  return (
    <article aria-live="polite" className="fixed inset-x-0 bottom-0 z-20 overflow-clip rounded-xl bg-card lg:absolute lg:top-24 lg:right-10 lg:bottom-auto lg:left-auto lg:w-[380px]">
      <button onClick={onClose} aria-label="Close" className="absolute top-3 right-3 grid size-11 place-items-center rounded-full bg-foreground text-background"><X className="size-5" /></button>
      <div className="h-44 bg-field-2 p-5 lg:h-72"><Model building={building} /></div>
      <div className="p-6">
        <h2 className="font-display text-4xl leading-none">{building.name}</h2>
        <p className="mt-3 text-lg leading-relaxed">{building.text}</p>
        <p className="mt-2 text-lg font-bold">{building.value}</p>
        <a href={action.href} className="mt-5 flex h-12 items-center justify-center rounded-lg bg-primary text-lg font-semibold text-primary-foreground">{action.label}</a>
      </div>
    </article>
  );
}

// src/components/block-chart.tsx: 4 to 7 bars, short names; the largest is five steps high
export function BlockChart({ title, bars }: { title: string; bars: { name: string; value: number; label: string }[] }) {
  const most = Math.max(...bars.map(({ value }) => value)), long = bars.length * 2, box = [-310, -215, long * 40 + 330, long * 20 + 275];
  return (
    <figure className="text-left">
      <figcaption className="max-w-[16ch] font-display text-[clamp(32px,4.4vw,60px)] leading-none">{title}</figcaption>
      <div className="relative">
        <svg viewBox={box.join(" ")} aria-hidden className="block w-full">
          <Block at={[-0.5, -0.5, -0.4]} size={[long, 2, 0.4]} fill="fill-card" />
          {bars.map(({ name, value }, index) => <Block key={name} at={[index * 2, 0, 0]} size={[1, 1, (value / most) * 5]} fill={["fill-primary", "fill-field-2", "fill-field-3", "fill-field-1"][index % 4]} windows />)}
        </svg>
        <ul>{bars.map(({ name, label }, index) => <li key={name} style={place(index * 80 - 64, index * 40 + 60, box)} className="absolute -translate-x-full -translate-y-1/2 leading-none whitespace-nowrap lg:text-xl">{name} <b>{label}</b></li>)}</ul>
      </div>
    </figure>
  );
}`,
};
