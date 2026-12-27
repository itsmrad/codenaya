import type { DesignKit } from "./kit";

export const tileBoard: DesignKit = {
  look: "tile board: one lacquer tray divided into compartments of very unequal size that share dark walls and fill the first screen; each holds another kind of thing: a drawing that leans over the wall, a huge number, a switch, a level, a dot chart, a list, a photo, a quote",
  asked: /\b(?:bento(?:[- ](?:box|grid|style))?|lunch ?box(?:es)?|compartments?|start screen|live tiles?|widgets?|(?:in|with) (?:little |small )?(?:tiles|squares|boxes)|(?:tile|widget) (?:board|wall|grid|layout)|mosaic|control panel|switchboard|launcher)\b/gi,
  subject: /\b(?:smart home|home automation|link[- ]in[- ]bio|(?:all )?about me|personal (?:page|site|website|homepage)|new tab page|family (?:hub|board|screen)|kitchen display|hallway screen)\b/gi,
  site: true,
  themes: [
    { light: ["#E6E9E4", "#FFFFFF", "#17201B", "#4F5A53", "#A8173F", "#FFFFFF"], dark: ["#0E1310", "#222B26", "#EEF3EE", "#AEBBB2", "#A5D8F0", "#0A1E2A"], fields: ["#FFC93C", "#FF9A86", "#A9D27C"] },
    { light: ["#D8E6F2", "#FFFFFF", "#12203A", "#48566E", "#B0154A", "#FFFFFF"], dark: ["#0A111E", "#1D2940", "#EAF1FA", "#A9B8CE", "#D3E88F", "#1A2408"], fields: ["#FF9DB8", "#FFD24A", "#8CC8F5"] },
    { light: ["#F3D9DC", "#FFF8F6", "#2A1219", "#6B4650", "#7B1230", "#FFF3F0"], dark: ["#190A0F", "#371C25", "#FBE8EA", "#D3AEB6", "#C9DDF2", "#101E2E"], fields: ["#FF8F6B", "#FFD36B", "#F7B3C6"] },
  ],
  fonts: { heading: ["Gabarito", [500, 600, 700, 800]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "1rem",
  rules: [
    "The first Board is the first screen, no header above it: name, h1, one sentence and one button stand in the huge tile. Its sizes fill 6 rows of 12 without a hole: huge, wide, small, tall, list, wide, small, strip. A second Board fills 4 rows: list, huge, strip, tall.",
    "No two neighbours hold the same kind of thing. Every tile is an answer or a control; none is only an icon with a title and two lines, none is empty; a picture is whole, never in its tile's colour, its name under it.",
    "One drawing leans over the lower wall of the huge tile by 36px, its foot above the small tile, never over words. Three tiles stay plain, the others take a field; two neighbours never share a colour.",
    "Text and titles are 18px, a number clamp(76px,10vw,150px) font-display leading-[0.8] at the foot of the tile. A list has 4 rows that share the height, 1px lines.",
    "What a switch or level sets is kept in the app's data.",
    "Vary: which kind stands where, what the level fills (water, light).",
  ],
  sample: { about: "a household's rooms", topic: /\b(?:household|rooms?|lamps?|heating)\b/i, names: [] },
  code: `// src/components/board.tsx: the dark ground shows as the walls between the tiles
export function Board({ first = false, children }: { first?: boolean; children: ReactNode }) {
  return <div className={cn("grid auto-rows-[minmax(168px,auto)] grid-flow-dense grid-cols-2 gap-1.5 rounded-3xl bg-foreground p-1.5 lg:grid-cols-12 lg:gap-2 lg:p-2 dark:bg-background", first ? "lg:h-[calc(100dvh-16px)] lg:max-h-[1080px] lg:min-h-[740px] lg:auto-rows-[minmax(0,1fr)]" : "lg:auto-rows-[minmax(148px,auto)]")}>{children}</div>;
}
// On a computer: columns by rows of 12.
const SIZES = {
  huge: "col-span-2 lg:col-span-6 lg:row-span-4", wide: "col-span-2 lg:col-span-4 lg:row-span-2", list: "col-span-2 lg:col-span-4 lg:row-span-3",
  tall: "row-span-2 lg:col-span-2 lg:col-start-11 lg:row-span-4", small: "lg:col-span-2 lg:row-span-2", strip: "col-span-2 lg:col-span-4",
};
const GROUNDS = { plain: "text-card-foreground", first: "bg-field-1 text-field-foreground", second: "bg-field-2 text-field-foreground", third: "bg-field-3 text-field-foreground", loud: "bg-primary text-primary-foreground" };
type Look = { size: keyof typeof SIZES; ground?: keyof typeof GROUNDS };
export function Tile({ size, ground = "plain", title, className, children }: Look & { title?: string; className?: string; children: ReactNode }) {
  return (
    <section className={cn("relative flex min-w-0 flex-col rounded-2xl bg-card p-5 lg:p-6", SIZES[size], GROUNDS[ground], className)}>
      {title && <h2 className="text-lg leading-tight font-semibold">{title}</h2>}
      {children}
    </section>
  );
}

// src/components/first-tile.tsx: drawing is one thing of the subject, its outline fills the square; corner holds the theme switch
export function FirstTile({ name, title, line, action, corner, drawing }: { name: string; title: string; line: string; action: { href: string; label: string }; corner?: ReactNode; drawing: ReactNode }) {
  return (
    <Tile size="huge" ground="first" className="z-10 pb-60 lg:p-9">
      <div className="flex min-h-11 items-center justify-between gap-4 text-xl leading-tight font-bold">{name}{corner}</div>
      <h1 className={cn("mt-6 font-display font-extrabold tracking-[-0.035em] text-balance wrap-break-word", title.length > 36 ? "max-w-[16ch] text-[clamp(36px,3.6vw,54px)] leading-none" : title.length > 22 ? "max-w-[12ch] text-[clamp(42px,4.8vw,72px)] leading-[0.95]" : "max-w-[12ch] text-[clamp(48px,6vw,92px)] leading-[0.92]")}>{title}</h1>
      <p className="mt-5 text-lg leading-snug lg:mt-auto lg:max-w-[42%]">{line}</p>
      <a href={action.href} className="mt-6 inline-flex h-13 items-center self-start rounded-full bg-primary px-7 text-lg font-semibold text-primary-foreground transition-transform hover:-translate-y-0.5">{action.label}</a>
      <div aria-hidden className="pointer-events-none absolute right-0 -bottom-7 size-60 lg:-right-3 lg:-bottom-9 lg:size-[min(48%,35vh)] [&_svg]:size-full">{drawing}</div>
    </Tile>
  );
}

// src/components/controls.tsx: tiles that are one control
export function SwitchTile({ title, note, on, onChange }: { title: string; note: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button role="switch" aria-checked={on} onClick={() => onChange(!on)} className={cn("group flex min-w-0 flex-col justify-between gap-4 rounded-2xl bg-card p-5 text-left text-lg leading-tight aria-checked:bg-field-2 aria-checked:text-field-foreground lg:p-6", SIZES.small)}>
      <i aria-hidden className="flex h-9 w-16 rounded-full border-2 border-current p-1"><i className="size-6 rounded-full bg-current transition-transform group-aria-checked:translate-x-7" /></i>
      <span><b className="block font-semibold">{title}</b>{note}</span>
    </button>
  );
}
// The tile fills like a measuring glass.
export function LevelTile({ title, note, unit, value, onChange }: { title: string; note: string; unit: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className={cn("relative isolate flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl bg-card bg-field-3 p-5 text-field-foreground has-focus-visible:outline-4 has-focus-visible:-outline-offset-8 has-focus-visible:outline-field-foreground lg:p-6", SIZES.tall)}>
      <span aria-hidden style={{ height: value + "%" }} className="absolute inset-x-0 bottom-0 -z-10 border-t-4 border-field-foreground bg-field-1" />
      {[...Array(19)].map((_, mark) => <i key={mark} aria-hidden style={{ bottom: mark * 5 + 5 + "%" }} className={cn("absolute right-0 -z-10 w-3 border-t-3 border-current", mark % 5 === 4 && "w-10")} />)}
      <span className="text-lg leading-tight"><b className="block font-semibold">{title}</b>{note}</span>
      <span className="font-display text-[clamp(48px,5vw,76px)] leading-none font-extrabold tracking-[-0.04em] tabular-nums">{value}<small className="ml-1 font-sans text-lg font-semibold tracking-normal">{unit}</small></span>
      <input type="range" min={0} max={100} value={value} onChange={(event) => onChange(Number(event.target.value))} className="absolute inset-0 size-full cursor-ns-resize touch-none opacity-0 [direction:rtl] [writing-mode:vertical-lr]" />
    </label>
  );
}

// src/components/dot-chart.tsx: in a wide tile; one column a day, press one to read it
export function DotChart({ title, unit, days }: { title: string; unit: string; days: { label: string; value: number }[] }) {
  const top = Math.max(1, ...days.map(({ value }) => value)), [picked, setPicked] = useState(days.findIndex(({ value }) => value === top));
  return (
    <Tile size="wide" title={title}>
      <p aria-live="polite" className="absolute top-4 right-5 font-display text-3xl font-bold tabular-nums lg:right-6">{days[picked]?.value} <span className="font-sans text-lg font-medium">{unit}</span></p>
      <div className="mt-auto flex justify-between pt-6">{days.map(({ label, value }, index) => (
        <button key={label} aria-pressed={index === picked} aria-label={label + ", " + value + " " + unit} onClick={() => setPicked(index)} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1 text-base text-muted-foreground aria-pressed:font-bold aria-pressed:text-primary">
          {Array.from({ length: Math.max(1, Math.round((value / top) * 7)) }, (_, dot) => <i key={dot} className="size-[clamp(13px,2vh,20px)] rounded-full bg-current" />)}<span className="mt-1.5">{label}</span>
        </button>
      ))}</div>
    </Tile>
  );
}`,
};
