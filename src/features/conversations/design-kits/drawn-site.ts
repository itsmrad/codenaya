import { STYLE_THEMES } from "../design-style";
import type { DesignKit } from "./kit";

export const drawnSite: DesignKit = {
  look: "drawn site: one flat scene from the subject fills the first screen edge to edge, a large serif line above it, the main action sits on the scene",
  asked: /\b(?:illustrat(?:ed|ions?)|drawn|storybook|whimsical|charming)\b/gi,
  subject: /\b(?:website|landing page|home ?page|restaurant|cafe|café|bakery|hotel|travel|trips?|tours?|trains?|camping|festival|events?|wedding|museum|farm|garden|portfolio|agency|non-?profit|charity)\b/gi,
  theme: STYLE_THEMES["night pine"],
  modes: "one",
  fonts: { heading: ["Young Serif", [400]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "1.375rem",
  rules: [
    "First screen: about 900px high, no side margins for the scene. Always the dark ground (wrap it in className=\"dark\"), the sections below stand on the light one.",
    "The h1 is clamp(46px,7.3vw,104px), font-normal, leading-[0.98], tracking-[-0.035em], two short lines, the second in the field-1 colour.",
    "Scene: 4-5 flat colours in three depths (far, middle, near), 25 to 50 simple shapes, one bright subject in the accent, one small slow movement. Draw what this business really has: its street, its oven, its boat.",
    "Below: ruled rows (2px lines, serif names, 25px padding), wide margins, py-24 between sections, no cards.",
    "Vary: time of day, what the scene shows and where the action sits (a sign, a counter, a ticket). For a daytime subject use the light ground in the first screen.",
  ],
  sample: "a night train",
  code: `// src/components/hero.tsx
export function Hero({ children }: { children: ReactNode }) {
  return (
    <section className="dark relative flex min-h-[900px] flex-col overflow-hidden bg-background text-foreground">
      <div className="mx-auto w-full max-w-7xl px-5 pt-32 md:px-11">
        <h1 className="font-display text-[clamp(46px,7.3vw,104px)] leading-[0.98] tracking-[-0.035em]">Fall asleep in Paris.<br /><span className="text-field-1">Wake up in Vienna.</span></h1>
        <p className="mt-5 max-w-xl text-xl text-muted-foreground">A bed, a door that locks, and fresh coffee before you arrive.</p>
      </div>
      <Scene />
      <div className="absolute inset-x-0 bottom-8 z-10 px-4">{children}</div>
    </section>
  );
}

// Far, middle, near: each depth one flat tone. No strokes, no shading.
function Scene() {
  return (
    <svg viewBox="0 0 1440 470" preserveAspectRatio="xMidYMax slice" aria-hidden="true" className="mt-auto h-[470px] w-full">
      <circle cx="1130" cy="84" r="70" className="fill-field-1" />
      <path d="M0 250 190 120 330 215 520 70 720 235 880 150 1060 250 1240 130 1440 240V470H0z" className="fill-card" />
      <path d="M520 70 575 116 540 128 512 112 474 104z" className="fill-foreground" />
      <path d="M0 300C200 230 330 300 540 270s360-40 520 0 260-10 380-20V470H0z" fill="#28624E" />
      <path d="M470 236l34-26 34 26v34h-68z" className="fill-background" /><path d="M484 242h13v13h-13zM510 242h13v13h-13z" className="fill-field-1" />
      <rect y="372" width="1440" height="98" fill="#0C231C" />
      <g className="motion-safe:animate-[ride_1.1s_ease-in-out_infinite_alternate]">
        {[0, 1, 2, 3].map((car) => (
          <g key={car} transform={"translate(" + (car * 292 - 38) + " 284)"}>
            <rect width="284" height="80" rx="9" className="fill-primary" /><rect y="58" width="284" height="8" className="fill-foreground" />
            {[22, 76, 130, 184].map((x) => <rect key={x} x={x} y="16" width="42" height="30" rx="6" className={(car + x) % 3 ? "fill-field-1" : "fill-background"} />)}
            <circle cx="32" cy="82" r="9" className="fill-foreground" /><circle cx="252" cy="82" r="9" className="fill-foreground" />
          </g>
        ))}
        <path d="M1130 284h96c62 0 104 34 118 66v14H1130z" className="fill-primary" /><path d="M1238 298c38 4 66 20 80 38h-80z" className="fill-background" />
      </g>
    </svg>
  );
}
// theme file: @keyframes ride { to { transform: translateY(-1.6px) } }

// src/components/action-bar.tsx: the main action, on the scene
export function ActionBar({ fields, action }: { fields: { label: string; options: string[] }[]; action: string }) {
  return (
    <form className="mx-auto grid max-w-[1060px] gap-1 rounded-[22px] bg-foreground p-3 text-background md:grid-flow-col md:auto-cols-fr">
      {fields.map(({ label, options }) => (
        <label key={label} className="rounded-2xl px-5 py-2 text-sm hover:bg-background/10">{label}
          <select className="block w-full appearance-none bg-transparent text-[19px] font-bold">{options.map((option) => <option key={option}>{option}</option>)}</select>
        </label>
      ))}
      <Button className="h-auto min-h-[62px] rounded-2xl text-lg font-bold">{action}</Button>
    </form>
  );
}

// src/components/ruled-rows.tsx: routes, dishes, opening times
export function RuledRows({ rows }: { rows: { name: string; detail: string; price: string }[] }) {
  return (
    <ul className="border-y-2 border-foreground">
      {rows.map(({ name, detail, price }) => (
        <li key={name} className="grid items-baseline gap-x-6 border-foreground py-6 text-lg transition-colors duration-200 not-first:border-t-2 hover:bg-field-1 hover:text-field-foreground md:grid-cols-[1.2fr_1fr_auto] md:px-4">
          <span className="font-display text-[29px] leading-tight tracking-tight">{name}</span><span>{detail}</span><span className="text-xl font-bold">{price}</span>
        </li>
      ))}
    </ul>
  );
}`,
};
