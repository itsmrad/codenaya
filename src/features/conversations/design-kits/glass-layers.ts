import type { DesignKit } from "./kit";

export const glassLayers: DesignKit = {
  look: "layers of glass: one large scene fills the screen and stays while see-through panels lie over it, a main panel, a smaller sheet in front of its edge, round and wide widgets, a floating dock of round buttons",
  asked: /\b(?:glass(?:morphism|morphic)|glassy|glass (?:look|style|design|cards?|panels?|ui|effect|theme|dashboard|app|website)|frosted|see[- ]through|translucent|liquid glass|frutiger aero|aero glass|aurora (?:look|style|background|glow|borealis)|northern lights|(?:vision|vr|ar)?[- ]?headset (?:look|style|design)|spatial (?:look|style|design|ui)|blurr(?:y|ed) (?:panels?|boxes|cards?|background|glass|look)|misty|foggy|media cent(?:re|er))\b/gi,
  subject: /\b(?:smart home|home (?:controls?|automation)|sauna|hot springs?|spa resort|lodge|cabins?|aquarium|planetarium|media (?:library|player)|movie nights?|screen ?saver|start page|sleep sounds?)\b/gi,
  site: true,
  themes: [
    { light: ["#E6EDF0", "#FFFFFF", "#17212A", "#4A5862", "#86294A", "#FFFFFF"], dark: ["#10171D", "#1B262E", "#F1F6F8", "#B4C3CB", "#FFC79A", "#25130A"], fields: ["#F8C19A", "#EE7F6B", "#6FAEC4", "#A8D3D8"], dimFields: ["#C98257", "#CB5F4E", "#3D8AA8", "#5A8F9B"] },
    { light: ["#E9F1F0", "#FFFFFF", "#15211F", "#475855", "#26302E", "#FFFFFF"], dark: ["#0E1817", "#182524", "#EEF7F5", "#AFC5C1", "#F6D66B", "#201A05"], fields: ["#9AD5E3", "#F6D66B", "#4FB09D", "#F2A48A"], dimFields: ["#3F93AD", "#CDA534", "#2C9280", "#C2705A"] },
    { light: ["#F3EAEC", "#FFFFFF", "#27171C", "#5F4850", "#8A1F45", "#FFFFFF"], dark: ["#1A1013", "#291B20", "#FBF0F2", "#CDB4BB", "#FFB3BD", "#2D0B16"], fields: ["#F4A9B0", "#F8CC74", "#8ABFAB", "#BFD9DE"], dimFields: ["#C66C78", "#CF9A3C", "#4F9680", "#5F8C96"] },
  ],
  fonts: { heading: ["Wix Madefor Display", [500, 600, 700]], text: ["Wix Madefor Text", [400, 500, 600]] },
  radius: "1.75rem",
  rules: [
    "The scene is a real photo or 5 to 9 very large flat shapes; it never scrolls. A third of it stays free: one main panel, one sheet over its edge, two or three widgets; no other overlap.",
    "All text lies on Glass, never on the scene. Glass keeps bg-card/80 and its text is foreground. No glass inside glass: rows in it are bg-foreground/8.",
    "h1 clamp(34px,4vw,58px) font-bold in the main panel. Text 17-18px. Widgets differ in size and shape: one round, one wide.",
    "The dock switches the main panel and the scene glides a little; View takes the glass away.",
    "Website: a form in the sheet, then panels of different width, left and right in turn, free scene between.",
    "Vary: the scene, what the sheet controls, the widgets' shapes, the dock at the left or below.",
  ],
  sample: { about: "a quiet place and its controls", topic: /\b(?:lodge|smart home)\b/i, names: [] },
  code: `// src/components/glass.tsx: the one surface
export function Glass({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("rounded-[32px] border border-card bg-card/80 shadow-xl backdrop-blur-2xl backdrop-saturate-150 dark:border-foreground/20", className)}>{children}</div>;
}

// src/components/scene.tsx: at, 0 to 1, moves the view a little
export function Scene({ at, photo, children }: { at: number; photo?: string; children?: ReactNode }) {
  return (
    <div aria-hidden className="fixed inset-0 -z-1 overflow-hidden bg-background">
      <div className="absolute -inset-x-[6%] inset-y-0 motion-safe:transition-transform duration-1000 dark:opacity-35" style={{ transform: "translateX(" + (0.5 - at) * 9 + "%)" }}>
        {/* DRAW HERE, in children: one place of this app, an svg with preserveAspectRatio="xMidYMid slice" and size-full: sky or wall in fill-field-1; hills, water or floor in fill-field-2 to 4 with long curves; one thing in fill-primary low at the right. No disc, nothing large in fill-card: glass vanishes */}
        {photo ? <img src={photo} alt="" className="size-full object-cover" /> : children}
      </div>
      {/* In the dark one hue */}
      <div className="absolute inset-0 hidden bg-[oklch(from_var(--background)_0.5_0.1_h)] mix-blend-color dark:block" />
    </div>
  );
}

// src/components/layers.tsx: the page; the dock floats left, on phones below
type Place = { id: string; label: string; icon: LucideIcon };
export function Layers({ name, aside, places, picked, onPick, scene, children }: { name: string; aside: ReactNode; places: Place[]; picked: string; onPick: (id: string) => void; scene: ReactNode; children: ReactNode }) {
  const [clear, setClear] = useState(false);
  return (
    <div className="min-h-dvh px-4 pt-4 pb-36 lg:pr-10 lg:pb-16 lg:pl-40">
      {scene}
      <header className="mx-auto flex max-w-[1200px] items-center justify-between gap-4"><Glass className="rounded-full px-6 py-3"><a href="#" className="text-lg leading-tight font-semibold">{name}</a></Glass><Glass className="flex items-center gap-1 rounded-full p-1">{aside}</Glass></header>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-4 z-10 mx-auto w-fit lg:inset-x-auto lg:top-1/2 lg:bottom-auto lg:left-8 lg:-translate-y-1/2">
        <Glass className="flex gap-1 rounded-[40px] p-2 lg:flex-col lg:gap-3">
          {[...places, { id: "", label: "View", icon: Eye }].map(({ id, label, icon: Icon }) => (
            <button key={id} aria-pressed={id ? id === picked && !clear : clear} onClick={() => { setClear(!id && !clear); if (id) onPick(id); }} className="group grid w-18 justify-items-center gap-0.5 text-sm leading-tight font-medium">
              <span className="grid size-13 place-items-center rounded-full group-hover:bg-foreground/10 group-aria-pressed:bg-primary group-aria-pressed:text-primary-foreground"><Icon className="size-6" /></span>{label}
            </button>
          ))}
        </Glass>
      </nav>
      <main className={cn("mx-auto max-w-[1200px] pt-28 lg:pt-12", clear && "invisible")}>{children}</main>
    </div>
  );
}

// src/components/front-pair.tsx: the only overlap
export function FrontPair({ main, sheet, above, below }: { main: ReactNode; sheet: ReactNode; above: ReactNode; below: ReactNode }) {
  return (
    <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Glass className="p-6 pb-12 md:p-10 lg:pr-20">{main}</Glass>
      <div className="relative -mt-6 grid content-between gap-5 px-3 lg:mt-0 lg:-ml-12 lg:px-0">
        <div className="flex flex-wrap items-center gap-5 max-lg:order-1 lg:pl-20">{above}</div>
        <Glass className="p-6 md:p-8">{sheet}</Glass>
        <div className="flex flex-wrap items-center gap-5 max-lg:order-2 lg:pl-20">{below}</div>
      </div>
    </section>
  );
}

// src/components/widget.tsx: with share round with a ring, else wide
export function Widget({ label, value, share }: { label: string; value: string; share?: number }) {
  if (share === undefined) return <Glass className="flex-1 px-6 py-5"><p className="text-base leading-tight">{label}<b className="mt-1 block font-display text-2xl leading-tight font-semibold">{value}</b></p></Glass>;
  return (
    <Glass className="relative grid size-40 shrink-0 place-content-center rounded-full text-center">
      <svg viewBox="0 0 100 100" aria-hidden className="absolute inset-0 size-full -rotate-90 fill-none" strokeWidth="5" strokeLinecap="round"><circle cx="50" cy="50" r="44" className="stroke-foreground" strokeOpacity="0.12" /><circle cx="50" cy="50" r="44" pathLength="100" strokeDasharray={share + " 100"} className="stroke-primary" /></svg>
      <b className="font-display text-3xl font-semibold">{value}</b><span className="max-w-24 text-base leading-tight">{label}</span>
    </Glass>
  );
}

// src/components/rows.tsx: in the main panel; the picked one stands in the sheet
export function Rows({ rows, picked, onPick }: { rows: { id: string; name: string; note: string; value: string; icon: ReactNode }[]; picked: string; onPick: (id: string) => void }) {
  return (
    <ul className="grid gap-1.5">{rows.map(({ id, name, note, value, icon }) => (
      <li key={id}><button aria-pressed={id === picked} onClick={() => onPick(id)} className="grid w-full grid-cols-[56px_minmax(0,1fr)] items-center gap-x-4 rounded-3xl p-2.5 text-left hover:bg-foreground/5 aria-pressed:bg-foreground/10 sm:grid-cols-[56px_minmax(0,1fr)_auto] sm:pr-5">
        <span className="grid size-14 place-items-center rounded-full bg-foreground/8 max-sm:row-span-2">{icon}</span>
        <span className="text-base leading-snug"><b className="block text-lg leading-tight font-semibold">{name}</b>{note}</span>
        <b className="text-lg font-semibold">{value}</b>
      </button></li>
    ))}</ul>
  );
}

// src/components/thick-slider.tsx
export function ThickSlider({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="relative flex h-16 items-center overflow-hidden rounded-full bg-foreground/15 px-6 focus-within:outline-3 focus-within:outline-foreground">
      <span aria-hidden className="absolute inset-y-0 left-0 border-r-6 border-foreground bg-card dark:bg-foreground/20" style={{ width: Math.max(4, value) + "%" }} />
      <span className="relative text-lg font-semibold">{label} {value}</span>
      <input type="range" value={value} onChange={(event) => onChange(Number(event.target.value))} className="absolute inset-0 size-full cursor-pointer opacity-0" />
    </label>
  );
}`,
};
