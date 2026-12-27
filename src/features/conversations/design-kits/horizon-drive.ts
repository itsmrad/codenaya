import type { DesignKit } from "./kit";

export const horizonDrive: DesignKit = {
  look: "evening road: a huge flat banded sun on a horizon, a grid floor running to the viewer, a two-tone title across the sun, silhouettes at both sides, a dial and a cassette below",
  asked: /\b(?:vapou?r ?wave|synth ?wave|retro ?wave|outrun|(?:nineteen-?)?eighties|(?:19)?80s|retro[- ]?futur(?:e|istic|ism)|neon sunset|miami (?:vice|style|look))\b/gi,
  subject: /\b(?:drive-?in|synth(?:esi[sz]ers?)?|roller (?:disco|rink|skating)|mixtapes?|cassettes?|car (?:meets?|shows?)|road trips?|(?:car|street) racing|racing (?:clubs?|teams?|leagues?|games?)|go-?kart(?:s|ing)?|laser tag|night (?:drives?|rides?|runs?))\b/gi,
  site: true,
  themes: [
    { light: ["#FFD9CC", "#FFF1EA", "#1A1430", "#5A4256", "#A8124E", "#FFF1EA"], dark: ["#0B1026", "#151C3B", "#FFF0E2", "#B7BEDC", "#FF5C93", "#14081A"], fields: ["#FFC53D", "#FF6F91", "#5FD6E6"] },
    { light: ["#FFD7A8", "#FFF0DC", "#2A0F12", "#69402F", "#9C1F2B", "#FFF0DC"], dark: ["#1C0A10", "#2F131B", "#FFEBD6", "#D8B1A4", "#FF8A4C", "#23090A"], fields: ["#FFB52E", "#FF7A59", "#FFA3BC"] },
    { light: ["#C9E6EA", "#F0FAFA", "#0E2329", "#3B565C", "#B01E3A", "#FFFFFF"], dark: ["#0A171B", "#13272D", "#EAF7F4", "#A6C0C2", "#FFD23F", "#1A1504"], fields: ["#FF6A55", "#FFD23F", "#74DCCB"] },
  ],
  modes: "dark first",
  fonts: { heading: ["Racing Sans One", [400]], text: ["Exo 2", [400, 500, 600, 700]] },
  radius: "1.25rem",
  rules: [
    "The scene fills the top; over its sky an absolute header: name, ThemeSwitch, on md one button. title is the whole headline, never cut.",
    "Site or event: Dashboard with a sentence and the button, then Cassette (the picked) beside Sides. Player: Cassette with back, play, next; the road moves only while sound plays.",
    "max-w-[1160px], px-4, 64-96px between sections.",
    "Vary: the silhouettes (palms, pylons), what skyline and dial measure, the sides of the tape.",
  ],
  sample: { about: "a drive-in cinema", topic: /\b(?:drive-?in|cinema|film|movie)/i, names: [] },
  code: `// src/components/horizon-scene.tsx
function Road({ moving }: { moving: boolean }) {
  const [shift, setShift] = useState(0);
  useEffect(() => {
    if (!moving || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const drive = setInterval(() => setShift((now) => (now + 0.014) % 1), 33);
    return () => clearInterval(drive);
  }, [moving]);
  return (
    <g className="stroke-primary" strokeWidth="2.5">
      {Array.from({ length: 41 }, (_, lane) => <path key={lane} d={"M" + (lane * 26 - 520) + " 480L" + (lane * 190 - 3800) + " 720"} />)}
      {Array.from({ length: 9 }, (_, row) => 442 + 250 / (1.62 + (row - shift) * 0.72)).map((y, row) => y > 480 && <path key={row} d={"M-1200 " + y + "H1200"} />)}
    </g>
  );
}
const SUN = [[80, 140], [232, 48], [294, 40], [348, 32], [398, 25], [442, 18]];
export function HorizonScene({ title, skyline, side, moving, onMove }: { title: string; skyline: number[]; side: ReactNode; moving: boolean; onMove: () => void }) {
  const words = title.split(" "), long = Math.max(4.6, title.length ** 0.5 * 1.1, ...words.map(({ length }) => length));
  return (
    <section className="relative h-[560px] overflow-hidden border-b-4 border-primary md:h-[min(86dvh,820px)]">
      <svg aria-hidden viewBox="-1200 0 2400 720" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
        {[250, 330, 400].map((y) => <path key={y} d={"M-1200 " + y + "H1200V480H-1200Z"} className="fill-primary/15" />)}
        <clipPath id="sun"><circle cy="290" r="205" /></clipPath>
        <g clipPath="url(#sun)">{SUN.map(([y, height], index) => <rect key={y} x="-215" y={y} width="430" height={height} className={index < 2 ? "fill-field-1" : "fill-field-2"} />)}</g>
        {[-1, 1].map((half) => skyline.map((value, index) => <rect key={half * (index + 1)} x={half * (270 + index * 62) - 28} y={460 - (value / Math.max(...skyline)) * 150} width="56" height="200" className="fill-muted-foreground dark:fill-card" />))}
        <path d="M-1200 480H1200V720H-1200Z" className="fill-background" /><Road moving={moving} />
      </svg>
      {/* DRAW HERE, as side: one tall silhouette, fill-foreground dark:fill-background, foot at the bottom */}
      {["left-0", "right-0 -scale-x-100"].map((place) => <div key={place} aria-hidden className={cn("absolute bottom-[31%] h-[62%] w-24 md:w-72", place)}>{side}</div>)}
      <h1 aria-label={title} className="absolute inset-x-0 bottom-[31%] mx-auto max-w-[860px] text-center font-display leading-[0.86] text-balance uppercase [-webkit-text-stroke:0.13em_var(--background)] [paint-order:stroke_fill]" style={{ fontSize: "calc(min(880px,104vw,88dvh)/" + long + ")" }}>
        {words.map((word, index) => <span key={index} className="relative mx-[0.12em] inline-block">{word}<span aria-hidden className="absolute inset-0 text-[color-mix(in_oklab,var(--primary)_65%,var(--foreground))] [clip-path:inset(52%_-9%_-9%)]">{word}</span></span>)}
      </h1>
      <button onClick={onMove} aria-label={moving ? "Stop" : "Drive"} className="absolute right-4 bottom-28 grid size-12 place-items-center rounded-full bg-foreground text-background">{moving ? <Pause /> : <Play />}</button>
    </section>
  );
}

// src/components/dashboard.tsx: share 0 to 1
export function Dashboard({ value, label, share, readouts, children }: { value: string; label: string; share: number; readouts: { label: string; value: string }[]; children: ReactNode }) {
  return (
    <section className="relative mx-4 -mt-20 grid max-w-[1160px] grid-cols-1 items-center gap-10 rounded-3xl border border-border bg-card p-6 md:grid-cols-2 md:p-12 xl:mx-auto">
      <div className="relative mx-auto w-full max-w-[460px] text-center">
        <svg aria-hidden viewBox="-200 -200 400 210" strokeWidth="9" className="block w-full">
          {Array.from({ length: 37 }, (_, index) => <path key={index} d="M-192 0H-160" transform={"rotate(" + index * 5 + ")"} className={index / 36 > share ? "stroke-input" : "stroke-field-1"} />)}
        </svg>
        <p className="absolute inset-x-0 bottom-0"><b className="block font-display text-[clamp(80px,8vw,112px)] leading-none font-normal">{value}</b><span className="text-lg font-semibold">{label}</span></p>
      </div>
      <div className="text-xl">{children}<dl className="mt-8 grid grid-cols-2 gap-5 border-t border-border pt-6">{readouts.map(({ label, value }) => <div key={label}><dt className="text-lg text-muted-foreground">{label}</dt><dd className="font-bold text-balance">{value}</dd></div>)}</dl></div>
    </section>
  );
}

// src/components/cassette.tsx: share has run, 0 to 1
export function Cassette({ title, side, share, on, children }: { title: string; side: string; share: number; on?: boolean; children?: ReactNode }) {
  return (
    <div className="rounded-3xl border border-border bg-card p-4 md:p-6">
      <div className="overflow-hidden rounded-xl bg-field-1 text-field-foreground">
        <p className="flex min-h-24 items-center justify-between gap-4 px-5"><b className="font-display text-[clamp(28px,3vw,40px)] leading-none font-normal text-balance">{title}</b><span className="shrink-0 text-lg font-bold">{side}</span></p>
        <i aria-hidden className="block h-8 border-b-[16px] border-field-3 bg-field-2" />
        <div aria-hidden className="mx-auto my-6 flex w-4/5 justify-between rounded-full bg-field-foreground p-3">{[1 - share, share].map((full, reel) => (
          <svg key={reel} viewBox="-50 -50 100 100" className="size-24 md:size-32"><circle r={21 + full * 28} className="fill-field-3" />
            <circle r="14" fill="none" strokeWidth="9" strokeDasharray="9 5.66" className={cn("stroke-field-foreground", on && "motion-safe:animate-[spin_4s_linear_infinite]")} /></svg>
        ))}</div>
      </div>
      <div className="flex items-center justify-center gap-4 pt-5 empty:hidden">{children}</div>
    </div>
  );
}

// src/components/sides.tsx
export function Sides({ sides, side, onSide, picked, onPick }: { sides: { name: string; tracks: { name: string; note: string; value: string }[] }[]; side: number; onSide: (side: number) => void; picked: number; onPick: (track: number) => void }) {
  return (
    <div>
      <div className="flex gap-3">{sides.map(({ name }, index) => <button key={name} aria-pressed={index === side} onClick={() => onSide(index)} className="h-12 flex-1 rounded-full border-2 border-foreground px-5 text-lg font-bold aria-pressed:bg-foreground aria-pressed:text-background">{name}</button>)}</div>
      <ol className="mt-4">{sides[side].tracks.map(({ name, note, value }, index) => (
        <li key={name} className="border-b border-border"><button onClick={() => onPick(index)} aria-current={index === picked} className="flex w-full items-center justify-between gap-5 py-4 text-left text-lg hover:text-primary aria-[current=true]:text-primary">
          <span><b className="block text-xl leading-tight">{name}</b><span className="block leading-snug text-muted-foreground">{note}</span></span><b className="shrink-0">{value}</b>
        </button></li>
      ))}</ol>
    </div>
  );
}`,
};
