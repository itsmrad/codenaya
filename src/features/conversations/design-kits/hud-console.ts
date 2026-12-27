import type { DesignKit } from "./kit";

export const hudConsole: DesignKit = {
  look: "control console of the future: one large round scope in the middle with rings, ticks and a sweep, a sight that glides to what is picked, cut-off corners on the panels at both sides, meters of slanted cells, a log",
  asked: /\b(?:cyber ?punk|cyber ?core|sci-?fi|science fiction|futuristic|hud|heads?-up display|cockpit|space ?ships?|star ?ships?|mission control|control (?:room|console|center|centre)|neon (?:city|district|signs?|glow|lights?)|night city|hacker(?! news)|holograms?|holographic|radar (?:screen|look|style|view)|like a (?:game|movie|film) (?:set )?(?:in|from) the future)\b/gi,
  subject: /\b(?:drones?|satellites?|rockets?|spacecraft|space (?:missions?|stations?|games?)|astronauts?|robots?|rovers?|submarines?|telescopes?|observator(?:y|ies)|escape rooms?|laser ?tag|capture the flag|esports?|command cent(?:re|er)s?)\b/gi,
  site: true,
  themes: [
    { light: ["#DCE2E3", "#F2F5F5", "#10181B", "#465359", "#A93A08", "#FFFFFF"], dark: ["#0A0F12", "#131B1F", "#EAF2F3", "#9FB2B8", "#FFC421", "#17120A"], fields: ["#FF6B52", "#4FC6DC", "#FFC421"] },
    { light: ["#D9E3E1", "#F0F6F4", "#0C1A1A", "#425654", "#A32348", "#FFFFFF"], dark: ["#061416", "#0E2225", "#E2F5F1", "#93B5B1", "#6DF0D8", "#04201C"], fields: ["#FF7D95", "#5FD6C4", "#F2D06B"] },
    { light: ["#E4E0E1", "#F7F5F5", "#1C1214", "#5B4B4E", "#A81E1E", "#FFFFFF"], dark: ["#140A0B", "#231416", "#FBEAE7", "#CDA9A6", "#FF6F55", "#210705"], fields: ["#FF6F55", "#F5B83D", "#8FC7D6"] },
  ],
  modes: "dark first",
  fonts: { heading: ["Oxanium", [500, 600, 700, 800]], text: ["Saira", [400, 500, 600]] },
  radius: "0rem",
  rules: [
    "The scope is the largest thing on the screen, 4 to 8 things at their places on a map, a ship, a sky. Pick one anywhere: all parts follow.",
    "Left the h1, 32-46px, one sentence and the meters; right the picked thing with one button, and the log; StatusStrip at the foot. On phones: h1, scope, details, log, meters.",
    "Whole plain words, 16-18px: no codes or made-up coordinates, nothing in capitals. Each action writes a line to the log.",
    "The accent is for what is picked and one button; field-1 for what is low, with a word.",
    "Vary: what the scope shows (on a website what is on offer), lines that join its things into a map of steps, what the ring counts.",
  ],
  sample: { about: "a watch over far-away things", topic: /\b(?:console|mission control)\b/i, names: [] },
  code: `// src/components/panel.tsx: .cut takes two corners off
// Adapted from cybercore-css 1.0.0 (MIT, © 2026 sebyx07)
// theme file: .cut { border-radius: 0 var(--c, 22px); corner-shape: bevel; } @supports not (corner-shape: bevel) { .cut { border-radius: 0; clip-path: polygon(0 0, calc(100% - var(--c, 22px)) 0, 100% var(--c, 22px), 100% 100%, var(--c, 22px) 100%, 0 calc(100% - var(--c, 22px))); } }
export function Panel({ title, side, children }: { title: string; side: string; children: ReactNode }) {
  return (
    <section className="cut rounded-none border border-border bg-card p-5 md:p-6">
      <h2 className="mb-4 flex items-center gap-3 font-display text-xl font-semibold">{title}<i aria-hidden className="h-px flex-1 bg-border" /><span className="text-base font-medium text-muted-foreground">{side}</span></h2>
      {children}
    </section>
  );
}

// src/components/console.tsx: children in this order: a div with h1 and sentence, Scope, a div with details and log, the meters
export function Console({ children }: { children: ReactNode }) {
  return <main className="mx-auto grid max-w-[1480px] grid-cols-1 items-start gap-6 px-5 pb-10 md:px-8 lg:grid-cols-[310px_minmax(0,1fr)_310px] lg:grid-rows-[auto_1fr] lg:gap-x-9 lg:[&>:last-child]:col-start-1 lg:[&>:nth-child(2)]:row-span-2 lg:[&>:nth-child(3)]:row-span-2">{children}</main>;
}

// src/components/scope.tsx: x and y in percent, 20 to 80; level 0 to 100
type Thing = { id: string; name: string; value: string; level: number; x: number; y: number; icon: ReactNode };
const CORNERS = ["top-0 left-0 border-t-2 border-l-2", "top-0 right-0 border-t-2 border-r-2", "bottom-0 left-0 border-b-2 border-l-2 max-md:hidden", "right-0 bottom-0 border-r-2 border-b-2 max-md:hidden"];
export function Scope({ things, picked, onPick, children }: { things: Thing[]; picked: string; onPick: (id: string) => void; children: ReactNode }) {
  const at = things.findIndex(({ id }) => id === picked), { name, value, level, x, y } = things[at];
  const step = (by: number) => onPick(things[(at + by + things.length) % things.length].id);
  return (
    <div className="mx-auto w-full max-w-[660px]">
      <div className="relative aspect-square">
        {CORNERS.map((corner) => <i key={corner} aria-hidden className={cn("absolute size-10 border-foreground", corner)} />)}
        {/* DRAW HERE, in children: the place from above or the thing itself, 5 to 9 large flat shapes in fill-field-1 to 3 and fill-foreground */}
        <div className="absolute inset-[12%] overflow-hidden rounded-full bg-card"><div className="size-full opacity-70">{children}</div></div>
        <svg viewBox="0 0 1000 1000" aria-hidden className="absolute inset-0 size-full fill-none">
          <g transform="translate(500 500)">
            <circle r="486" pathLength="360" strokeDasharray="0.6 4.4" strokeWidth="16" className="stroke-muted-foreground" />
            {Array.from({ length: 72 }, (_, cell) => <path key={cell} d="M0-404V-448" transform={"rotate(" + cell * 5 + ")"} strokeWidth="24" className={cell < level * 0.72 ? "stroke-primary" : "stroke-border"} />)}
            {[126, 253, 380].map((radius) => <circle key={radius} r={radius} strokeWidth="2" className="stroke-foreground" strokeOpacity="0.4" />)}
            <path d="M0 0V-380A380 380 0 0 1 190-329Z" className="fill-foreground motion-safe:animate-[spin_14s_linear_infinite]" fillOpacity="0.14" />
          </g>
          <g className="stroke-foreground motion-safe:transition-transform motion-safe:duration-700 dark:stroke-primary" style={{ transform: "translate(" + x * 10 + "px," + y * 10 + "px)" }} strokeWidth="4">
            <g className="max-md:scale-160"><circle r="70" pathLength="80" strokeDasharray="12 8" strokeDashoffset="-4" strokeWidth="9" /><path d="M-128 0H-86M86 0H128M0-128V-86M0 86V128" /></g>
          </g>
        </svg>
        {things.map(({ id, name, icon, x, y }) => (
          <button key={id} aria-label={name} aria-pressed={id === picked} onClick={() => onPick(id)} style={{ left: x + "%", top: y + "%" }} className="cut absolute grid size-12 -translate-1/2 place-items-center border-2 border-foreground bg-background [--c:12px] aria-pressed:border-primary">{icon}</button>
        ))}
      </div>
      <div className="cut relative mx-auto -mt-[3%] flex max-w-[440px] items-center rounded-none border border-border bg-card p-3">
        <button aria-label="Previous" onClick={() => step(-1)} className="grid size-12 place-items-center hover:bg-secondary"><ChevronLeft className="size-6" /></button>
        <p aria-live="polite" className="flex-1 text-center text-lg leading-tight font-medium"><b className="block font-display text-[clamp(34px,3.4vw,48px)] leading-none font-bold tabular-nums">{value}</b>{name}</p>
        <button aria-label="Next" onClick={() => step(1)} className="grid size-12 place-items-center hover:bg-secondary"><ChevronRight className="size-6" /></button>
      </div>
    </div>
  );
}

// src/components/meters.tsx
export function Meters({ things, picked, onPick }: { things: Thing[]; picked: string; onPick: (id: string) => void }) {
  return (
    <ul className="grid gap-1">{things.map(({ id, name, value, level }) => (
      <li key={id}><button aria-pressed={id === picked} onClick={() => onPick(id)} className="w-full border-l-4 border-transparent px-3 py-2.5 text-left hover:bg-secondary aria-pressed:border-primary">
        <span className="flex justify-between gap-3 text-base leading-tight font-medium"><span>{name}</span><span className="font-display font-semibold whitespace-nowrap tabular-nums">{level < 25 && "Low, "}{value}</span></span>
        <span aria-hidden className="mt-2 flex gap-[3px]">{Array.from({ length: 24 }, (_, cell) => <i key={cell} className={cn("h-3 flex-1 -skew-x-12", cell >= level * 0.24 ? "bg-border" : level < 25 ? "bg-field-1" : id === picked ? "bg-primary" : "bg-muted-foreground")} />)}</span>
      </button></li>
    ))}</ul>
  );
}

// src/components/log.tsx
export function Log({ lines }: { lines: { time: string; text: string }[] }) {
  return <ol role="log" className="grid gap-3">{lines.map(({ time, text }, index) => <li key={time + text} className={cn("grid grid-cols-[56px_1fr] text-base leading-snug", index > 0 && "text-muted-foreground")}><time className="font-display font-semibold tabular-nums">{time}</time>{text}</li>)}</ol>;
}

// src/components/status-strip.tsx
export function StatusStrip({ items }: { items: { label: string; value: string }[] }) {
  return <dl className="flex flex-wrap justify-between gap-x-8 gap-y-2 border-y border-border py-4">{items.map(({ label, value }) => <div key={label} className="flex gap-3 text-lg"><dt className="text-muted-foreground">{label}</dt><dd className="font-display font-semibold">{value}</dd></div>)}</dl>;
}`,
};
