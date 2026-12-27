import type { DesignKit } from "./kit";

export const mapPlaces: DesignKit = {
  look: "map and places: a drawn map fills the first screen, water, parks, streets lined with houses, numbered pins; the list floats on it, choosing moves the map, stops join into a walk",
  asked: /\b(?:(?:interactive|drawn|illustrated|treasure|tourist|city|town|street|trail|park|metro|tube|transit|subway|island) maps?|maps? (?:app|view|style|look|of (?:the|our|my))|on (?:a|the) map|floor ?plans?|treasure hunt|like an? (?:old |paper |folded |fold-out )?map|cartograph\w*|atlas)\b/gi,
  subject: /\b(?:(?:city|town|travel|neighbou?rhood|walking|island) guides?|(?:walking|city|audio|guided) tours?|sightseeing|places (?:near|to (?:see|go|visit|eat))|near me|treasure hunts?|scavenger hunts?|delivery (?:zones?|areas?|rounds?)|store (?:finder|locator)|(?:hiking|cycling|walking|bike) (?:trails?|routes?|paths?)|campsites?|zoo|theme parks?|metro lines?|landmarks?)\b/gi,
  site: true,
  themes: [
    { light: ["#EDEFEA", "#FFFFFF", "#14202E", "#4B5866", "#B3123C", "#FFFFFF"], fields: ["#7CC3EC", "#A9D26B", "#FFCB3D"] },
    { light: ["#F7D5CB", "#FFF8F5", "#2C1310", "#6B443D", "#7C1534", "#FFF3EE"], fields: ["#8CCBE0", "#F2BC3E", "#EE8E78"] },
    { light: ["#F3DFA4", "#FFF9E4", "#2A1E0C", "#5F4C2A", "#4B260F", "#FFF3D0"], fields: ["#93C6D6", "#C3CC72", "#EBA552"] },
  ],
  modes: "one",
  fonts: { heading: ["Sansita", [700, 800]], text: ["Overpass", [400, 500, 600, 700]] },
  radius: "1rem",
  rules: [
    "The map is the whole first screen; name, h1 (whose map, what to do) and list stand in its one panel.",
    "1000 by 1000 points: places between 120 and 880, all else runs on to -500 and 1500. 8 to 14 streets with bends; a crossing is a point of both, a place a point of a street.",
    "3 to 6 drawings, 70-150 wide, none under a pin or name. 6 to 14 places, 3 to 5 kinds.",
    "Vary: town, trail (an island), rooms (a plan), and what is joined: a walk, a round, a hunt.",
  ],
  sample: { about: "a walk through a town", topic: /\b(?:city|town|walk|harbou?r|guide)/i, names: [] },
  code: `// src/lib/map.ts: walk goes along the streets, from point to point
export type Point = [number, number];
export type Place = { id: string; name: string; kind: string; at: Point; line: string; text: string; value: string; picture?: ReactNode };
export type MapData = { look: keyof typeof STREETS; sea?: boolean; areas: { ground: keyof typeof GROUNDS; points: Point[] }[]; rivers: Point[][]; trees: Point[][]; streets: Point[][] };
const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
export function walk(from: Point, to: Point, streets: Point[][]): Point[] {
  const ways = [[from]];
  for (const way of ways) for (const street of streets) {
    const here = street.findIndex((point) => same(point, way.at(-1)!));
    for (const next of here < 0 ? [] : [street[here - 1], street[here + 1]]) if (next && !ways.some((known) => same(known.at(-1)!, next))) ways.push([...way, next]);
  }
  return ways.find((way) => same(way.at(-1)!, to)) ?? [from, to];
}

// src/lib/use-view.ts: stands on the open place, else shows all
export function useView(open?: Place) {
  const frame = useRef<HTMLDivElement>(null), last = useRef<Point>([0, 0]);
  const [size, setSize] = useState([980, 900]), [view, setView] = useState({ x: 500, y: 500, zoom: 1, held: false });
  useEffect(() => { const watch = new ResizeObserver(([{ contentRect: { width, height } }]) => setSize([width, height])); watch.observe(frame.current!); return () => watch.disconnect(); }, []);
  useEffect(() => { setView({ x: open?.at[0] ?? 500, y: open?.at[1] ?? 500, zoom: open ? 1.8 : 1, held: false }); if (open) scrollTo(0, 0); }, [open]);
  const unit = (Math.min(...size) / 1000) * view.zoom;
  const put = ([x, y]: Point) => "translate(" + (size[0] / 2 + (x - view.x) * unit) + "px," + (size[1] / 2 + (y - view.y) * unit) + "px)";
  const drag = (event: React.PointerEvent) => {
    const { clientX: x, clientY: y } = event, [a, b] = last.current;
    last.current = [x, y];
    if (event.type === "pointerdown") event.currentTarget.setPointerCapture(event.pointerId);
    else if (event.buttons) setView((now) => ({ ...now, x: now.x - (x - a) / unit, y: now.y - (y - b) / unit, held: true }));
  };
  return { frame, unit, put, drag, glide: view.held ? "" : "motion-safe:[transition:transform_.7s]" };
}

// src/components/map-page.tsx: ids are numbers, first those joined at the start
const GROUNDS = { land: "fill-background stroke-card/40 [stroke-width:70]", water: "fill-field-1", park: "fill-field-2", quarter: "fill-field-3", room: "fill-card stroke-foreground [stroke-width:8]" };
const STREETS = { town: "stroke-card [stroke-width:24]", trail: "stroke-foreground [stroke-dasharray:1_16] [stroke-width:7]", rooms: "stroke-none" };
const middle = (a: Point, b: Point) => (a[0] + b[0]) / 2 + "," + (a[1] + b[1]) / 2;
const shore = (points: Point[]) => "M" + middle(points.at(-1)!, points[0]) + points.map((point, index) => "Q" + point + " " + middle(point, points[index + 1] ?? points[0])).join("");
const lines = (all: Point[][], className: string) => <g className={className}>{all.map((points, index) => <polyline key={index} points={points.join(" ")} />)}</g>;
const tone = (joined: boolean) => (joined ? "bg-primary text-primary-foreground" : "bg-sidebar text-sidebar-foreground");
export function MapPage({ name, title, map, places, first, add, tell, children }: { name: string; title: string; map: MapData; places: Place[]; first: string[]; add: string; tell: (stops: number, length: number) => string; children?: ReactNode }) {
  const [kind, setKind] = useState("All"), [open, setOpen] = useState<Place>(), [stops, setStops] = useState(places.filter(({ id }) => first.includes(id)));
  const { frame, unit, put, drag, glide } = useView(open), shown = places.filter((place) => kind === "All" || place.kind === kind), joined = open && stops.includes(open);
  const way = stops.flatMap(({ at }, index) => (index ? walk(stops[index - 1].at, at, map.streets) : [at]));
  const length = way.reduce((sum, [x, y], index) => sum + (index && Math.hypot(x - way[index - 1][0], y - way[index - 1][1])), 0);
  return (
    <main className="relative overflow-clip lg:h-dvh lg:max-h-[1080px]">
      <div ref={frame} className="sticky top-0 h-[50dvh] max-lg:max-h-[440px] lg:absolute lg:inset-0 lg:left-[460px] lg:h-auto">
        <div onPointerDown={drag} onPointerMove={drag} className={cn("absolute -inset-[460px] cursor-grab touch-none", map.sea && "bg-field-1")} />
        <svg aria-hidden fill="none" strokeLinecap="round" strokeLinejoin="round" className="pointer-events-none absolute size-full overflow-visible"><g className={glide} style={{ transform: put([0, 0]) + " scale(" + unit + ")" }}>
          {map.areas.map(({ ground, points }, index) => <path key={index} d={ground === "room" ? "M" + points + "Z" : shore(points)} className={GROUNDS[ground]} />)}
          {map.look === "town" && lines(map.streets, "stroke-foreground opacity-15 [stroke-dasharray:34_5] [stroke-linecap:butt] [stroke-width:70]")}
          {lines(map.rivers, "stroke-field-1 [stroke-width:80]")}{lines(map.streets, STREETS[map.look])}{lines(map.trees, "stroke-foreground opacity-40 [stroke-dasharray:0_32] [stroke-width:23]")}{lines([way], "stroke-primary [stroke-width:12]")}
          {children /* DRAW HERE: a church, a boat, 4 to 9 flat shapes each, in fill-card, fill-foreground, fill-primary; names of parks: <text className="fill-field-foreground text-2xl font-bold max-lg:hidden"> */}
        </g></svg>
        {shown.map((place) => (
          <button key={place.id} tabIndex={-1} title={place.name} onClick={() => setOpen(place)} style={{ transform: put(place.at) }} className={cn("absolute hover:z-10", glide, place === open && "z-10")}>
            <span className={cn("absolute bottom-2 -left-5 grid size-10 -rotate-45 place-items-center [border-radius:50%_50%_50%_0] ring-3 ring-card", tone(stops.includes(place)), place === open && "bottom-5.5 scale-150")}><b className="rotate-45 text-lg">{place.id}</b></span>
          </button>
        ))}
      </div>
      <section className="relative -mt-5 flex flex-col overflow-clip rounded-2xl bg-card lg:absolute lg:inset-y-5 lg:left-5 lg:mt-0 lg:w-[440px]">
        <div className="p-6">
          <b className="text-lg">{name}</b>
          <h1 className="mt-2 mb-5 font-display text-[clamp(32px,3vw,42px)] leading-none font-extrabold text-balance">{title}</h1>
          <div className="flex flex-wrap gap-2">{["All", ...new Set(places.map((place) => place.kind))].map((one) => <button key={one} aria-pressed={kind === one} onClick={() => setKind(one)} className="h-11 rounded-full border border-border px-4 font-semibold aria-pressed:bg-foreground aria-pressed:text-background">{one}</button>)}</div>
        </div>
        <ul className="grow lg:overflow-y-auto">{shown.map((place) => (
          <li key={place.id}><button aria-pressed={place === open} onClick={() => setOpen(place)} className="grid w-full grid-cols-[40px_1fr_auto] items-center gap-4 border-t border-border px-6 py-3.5 text-left hover:bg-secondary aria-pressed:bg-secondary">
            <b className={cn("grid size-10 place-items-center rounded-full text-lg", tone(stops.includes(place)))}>{place.id}</b>
            <span><b className="block text-lg">{place.name}</b><span className="text-muted-foreground">{place.line}</span></span><b>{place.value}</b>
          </button></li>
        ))}</ul>
        <p aria-live="polite" className="sticky bottom-0 bg-primary px-6 py-4 text-lg font-bold text-primary-foreground">{tell(stops.length, length)}</p>
      </section>
      {open && (
        <article className="fixed inset-x-0 bottom-0 z-20 overflow-clip rounded-2xl bg-card lg:absolute lg:right-5 lg:bottom-5 lg:left-auto lg:w-[380px]">
          <button onClick={() => setOpen(undefined)} aria-label="Close" className="absolute top-3 right-3 grid size-11 place-items-center rounded-full bg-foreground text-background"><X className="size-5" /></button>
          <div className="h-32 bg-field-3 lg:h-52">{open.picture /* DRAW HERE: the place, to the edges */}</div>
          <div className="p-6">
            <h2 className="font-display text-3xl font-bold">{open.name}</h2>
            <p className="mt-2 mb-5 text-lg">{open.text}</p>
            <button aria-pressed={joined} onClick={() => setStops(joined ? stops.filter((stop) => stop !== open) : [...stops, open])} className="h-12 w-full rounded-lg bg-primary text-lg font-semibold text-primary-foreground">{joined ? "Take it off" : add}</button>
          </div>
        </article>
      )}
    </main>
  );
}`,
};
