import { STYLE_THEMES } from "../design-style";
import { SITE_HEADER, type DesignKit } from "./kit";

export const drawnSite: DesignKit = {
  look: "drawn site: one flat scene from the subject fills the first screen edge to edge, a large serif line above it, the main action sits on the scene",
  asked: /\b(?:illustrat(?:ed|ions?)|drawn|storybook|whimsical|charming)\b/gi,
  subject: /\b(?:restaurant|cafe|café|bakery|hotel|travel|trips?|tours?|trains?|camping|festival|events?|museum|farm|garden|portfolio|non-?profit|charity)\b/gi,
  site: true,
  themes: [
    // Ink buttons: no green accent on cream.
    { ...STYLE_THEMES["night pine"], light: ["#FBF1D9", "#FFFAEC", "#12261E", "#4C5B50", "#1B1D1A", "#F7CF5E"] },
    { light: ["#FFF3E2", "#FFFAF1", "#2B130C", "#6B4E43", "#7A1F12", "#FFE3B0"], dark: ["#43150D", "#5E2417", "#FFF0DC", "#EBCBB5", "#FFC145", "#2B130C"], fields: ["#FFC145", "#FF8A5C", "#F2D3B0"] },
    { light: ["#FBF3E1", "#FFFBF2", "#1C1A17", "#625A4C", "#1C1A17", "#FFCB3D"], dark: ["#1C1A17", "#302C26", "#FBF3E1", "#CFC5B0", "#FF7A4D", "#1D0A02"], fields: ["#FFCB3D", "#FF7A4D", "#CFE0B8"] },
  ],
  modes: "one",
  fonts: { heading: ["Young Serif", [400]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "1.375rem",
  rules: [
    "First screen: about 780px high, the scene seen without scrolling, no side margins for the scene. Always the dark ground (wrap it in className=\"dark\"), the sections below stand on the light one.",
    "The h1 is clamp(46px,7.3vw,104px), font-normal, leading-[0.98], tracking-[-0.035em], two short lines, the second in the field-1 colour.",
    "Scene: 4-5 flat colours in three depths (far, middle, near), 25 to 50 simple shapes, one bright subject in the accent, one small slow movement. Draw what this business really has: its street, its oven, its boat.",
    "Below: ruled rows (2px lines, serif names, 25px padding), wide margins, py-24 between sections, no cards.",
    "Vary: time of day, what the scene shows and where the action sits (a sign, a counter, a ticket). For a daytime subject use the light ground in the first screen.",
  ],
  sample: { about: "a traveller's site", topic: /\b(?:travel|train|trip)/i, names: [] },
  code: `${SITE_HEADER}

// src/components/hero.tsx
export function Hero({ first, second, text, children }: { first: string; second: string; text: string; children: ReactNode }) {
  return (
    <section className="dark relative flex min-h-[780px] flex-col overflow-hidden bg-background text-foreground">
      <div className="mx-auto w-full max-w-7xl px-5 pt-14 md:px-11">
        <h1 className="font-display text-[clamp(46px,7.3vw,104px)] leading-[0.98] tracking-[-0.035em]">{first}<br /><span className="text-field-1">{second}</span></h1>
        <p className="mt-5 max-w-xl text-xl text-muted-foreground">{text}</p>
      </div>
      <Scene />
      <div className="z-10 px-4 max-md:-mt-10 max-md:pb-8 md:absolute md:inset-x-0 md:bottom-8">{children}</div>
    </section>
  );
}

// The frame is ready, the picture is yours: 25 to 50 flat shapes from this app's own subject.
function Scene() {
  return (
    <svg viewBox="0 0 1440 470" preserveAspectRatio="xMidYMax slice" aria-hidden="true" className="mt-auto h-[470px] w-full">
      {/* DRAW HERE, far (y 70 to 300): one skyline or horizon, className="fill-card"; a sun, lamp or clock, "fill-field-1" */}
      {/* DRAW HERE, middle (y 230 to 370): the street, room or land it happens in, "fill-card" and "fill-secondary", lit windows "fill-field-1" */}
      {/* DRAW HERE, near (y 280 to 470): the bright subject, 300 to 900 wide, "fill-primary" with "fill-foreground" and "fill-background" details; a dark floor from y 372 */}
      {/* Wrap one part in <g className="motion-safe:animate-[ride_2s_ease-in-out_infinite_alternate]"> */}
    </svg>
  );
}
// theme file: @keyframes ride { to { transform: translateY(-2px); } }

// src/components/action-bar.tsx: the main action, on the scene
export function ActionBar({ fields, action }: { fields: { label: string; options: string[] }[]; action: string }) {
  return (
    <form className="mx-auto grid max-w-[1060px] gap-1 rounded-[22px] bg-foreground p-3 text-background md:grid-flow-col md:auto-cols-fr">
      {fields.map(({ label, options }) => (
        <label key={label} className="rounded-2xl px-5 py-2 text-sm hover:bg-background/10">{label}
          <select className="block min-h-8 w-full appearance-none bg-transparent text-[19px] font-bold">{options.map((option) => <option key={option}>{option}</option>)}</select>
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
