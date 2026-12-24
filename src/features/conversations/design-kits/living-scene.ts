import type { DesignKit } from "./kit";

export const livingScene: DesignKit = {
  look: "living scene: one drawn scene fills the screen and follows the data, a very large headline tells people what to do, a strip of moments at the bottom changes both",
  asked: /\b(?:atmospheric|scenic|immersive)\b/gi,
  subject: /\b(?:weather|forecast|rain|tides?|surf(?:ing)?|ski(?:ing)?|snow|air quality|commut(?:e|ing)|departures?|sunrise|sunset|sky|stars|astronomy|hik(?:e|es|ing)|fishing|sailing|solar)\b/gi,
  themes: [
    { light: ["#FFE071", "#FFF4C4", "#201A05", "#5C4A10", "#7A4A10", "#FFFFFF"], fields: ["#FFC9A3", "#FF9478", "#F2B632"] },
    { light: ["#FFCDB0", "#FFF1E6", "#2A1008", "#6A3A28", "#7E2A18", "#FFFFFF"], fields: ["#FFE08A", "#FF9C7A", "#F0A070"] },
    { light: ["#F1E3C4", "#FFFBF0", "#221B0C", "#5E5236", "#6B2F1A", "#FFFFFF"], fields: ["#FFD27A", "#F59A7A", "#D9BE86"] },
  ],
  modes: "one",
  fonts: { heading: ["Unbounded", [500, 600, 700]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "1rem",
  rules: [
    "One screen, min-h-dvh, no cards, no sidebar: small header, headline and one huge number, the scene, the strip. The scene touches both edges and the strip.",
    "The h1 is clamp(34px,4.9vw,70px) leading-[1.04] tracking-[-0.06em] and gives advice in one or two short sentences, worked out from the data: until when, what to take, when to leave. The number is clamp(74px,10vw,150px).",
    "Four moods colour everything (morning, day, evening, night), chosen by the picked moment. Nothing else has a colour of its own.",
    "The scene shows the data: what moves across, what falls, which lights are on. Always one thing that changes when another moment is picked.",
    "Vary: the scene (a harbour, a slope, a station, a field), what moves, and hours, days or stops in the strip.",
  ],
  sample: { about: "a day's weather in a city", topic: /\b(?:weather|forecast|rain)/i, names: [] },
  code: `// src/components/living-scene.tsx
type Mood = "morning" | "day" | "evening" | "night";
const MOODS: Record<Mood, string> = { morning: "bg-field-1 text-field-foreground", day: "bg-background text-foreground", evening: "bg-field-2 text-field-foreground", night: "bg-foreground text-background" };
export type Moment = { id: string; label: string; value: string; mood: Mood; kind: string };
export function LivingScene({ header, moments, advise }: { header: ReactNode; moments: Moment[]; advise: (moment: Moment) => { title: string; text: string; note: string } }) {
  const [picked, setPicked] = useState(0);
  const moment = moments[picked], { title, text, note } = advise(moment);
  return (
    <main className={cn("flex min-h-dvh flex-col overflow-hidden transition-colors duration-500", MOODS[moment.mood])}>
      {header}
      <section className="grid grid-cols-1 items-start gap-6 px-5 pt-3 md:grid-cols-[minmax(0,1fr)_auto] md:px-11">
        <div aria-live="polite"><h1 className="max-w-[12.5em] text-[clamp(34px,4.9vw,70px)] leading-[1.04] font-semibold tracking-[-0.06em] text-balance">{title}</h1><p className="mt-4 text-[21px]">{text}</p></div>
        <p className="font-display text-[clamp(74px,10vw,150px)] leading-[0.86] font-medium tracking-[-0.08em] md:text-right">{moment.value}<span className="mt-3.5 block font-sans text-[19px] leading-tight font-semibold tracking-normal">{note}</span></p>
      </section>
      <Scene moment={moment} at={moments.length > 1 ? picked / (moments.length - 1) : 0} />
      <div className="flex gap-1 overflow-x-auto bg-primary px-4 py-5 text-primary-foreground md:justify-center md:px-11">
        {moments.map(({ id, label, value }, index) => (
          <button key={id} aria-pressed={index === picked} onClick={() => setPicked(index)} className="grid min-w-16 shrink-0 justify-items-center gap-1.5 rounded-2xl py-3 font-semibold hover:bg-primary-foreground/15 aria-pressed:bg-primary-foreground aria-pressed:text-primary md:flex-1">
            <span>{label}</span><b className="text-[19px]">{value}</b>
          </button>
        ))}
      </div>
    </main>
  );
}

// The frame is ready, the picture is yours. at runs from 0 (first moment) to 1 (last one).
function Scene({ moment, at }: { moment: Moment; at: number }) {
  return (
    <svg viewBox="0 0 1440 420" preserveAspectRatio="xMidYMax slice" aria-hidden="true" data-kind={moment.kind} className="mt-2 min-h-72 w-full flex-1">
      <g className="transition-transform duration-500" style={{ transform: "translate(" + (120 + at * 1200) + "px," + (290 - Math.sin(at * Math.PI) * 210) + "px)" }}>
        {/* DRAW HERE around 0,0, about 120 wide: the one thing that crosses the scene as time passes */}
      </g>
      {/* DRAW HERE, only for some kinds: what is in the air, shown when moment.kind asks for it, opacity-0 otherwise */}
      {/* DRAW HERE, far (y 230 to 420): one long hill, coast or roofline from edge to edge, className="fill-field-3" */}
      {/* DRAW HERE, near (y 190 to 420): 8 to 15 simple shapes of this app's own place from edge to edge, className="fill-primary", down to y 420 so that they join the strip; small lights in "fill-field-1" */}
    </svg>
  );
}`,
};
