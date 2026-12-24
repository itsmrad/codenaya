import { SITE_HEADER, type DesignKit } from "./kit";

export const softwareSite: DesignKit = {
  look: "software site: one flat bright ground, a very large headline, beside it the product itself as a small demo that plays, then one dark band with something to try, prices as columns between lines, plain questions",
  asked: /\b(?:start-?up(?:py| look| style)|product-?led)\b/gi,
  // Only in the words of a public page: "software for invoices" is a tool, not a site.
  subject: /\b(?:launch page|product page|pricing page|waitlist|(?:saas|software|start-?up|app|ai|agency) (?:web ?site|landing page|home ?page)|(?:web ?site|page) (?:for|of) (?:(?:my|our|an?|the|new) )*(?:[\w-]+ ){0,2}(?:saas|software|start-?up|app|ai|agency|tool|extension|plugin|api))\b/gi,
  site: true,
  themes: [
    { light: ["#DDF247", "#FFFFFF", "#14160A", "#4A4F2C", "#14160A", "#FFFFFF"], fields: ["#DDF247", "#F3F4EA"] },
    { light: ["#FFC93C", "#FFFFFF", "#1C1405", "#5A4310", "#1C1405", "#FFFFFF"], fields: ["#FFC93C", "#FBF4E2"] },
    { light: ["#FF9A76", "#FFFAF7", "#22100A", "#5A2A1A", "#22100A", "#FFFAF7"], fields: ["#FF9A76", "#FBECE5"] },
  ],
  modes: "one",
  fonts: { heading: ["Bricolage Grotesque", [400, 500, 600, 700, 800]] },
  radius: "1.75rem",
  rules: [
    "First screen: max-w-[1360px], grid-cols-1 lg:grid-cols-[1.08fr_1fr] gap-16. The h1 is clamp(50px,7.1vw,104px) font-bold leading-[0.92] tracking-[-0.042em] and says what people get in at most six words; one sentence on how; one pill button; one line that takes away a worry.",
    "The demo is the product at work on one believable case, start to finish, in 3 to 5 steps. It plays by itself once seen, a click takes over, it has a Pause button and holds still with reduced motion. Never a screenshot in a browser frame.",
    "Then one bg-foreground band where visitors put in their own numbers or words and see at once what it means for them, the answer inside an 82px sentence.",
    "Prices stand on bg-card between 3px lines, not in boxes. Questions are the ones a doubtful buyer asks, answered in two sentences. No logo wall, no invented reviews or customer counts.",
    "Vary: what the demo plays, what people try in the band, two or three prices.",
  ],
  sample: { about: "a small tool's own page", topic: /\b(?:tool|software|saas|app)\b/i, names: [] },
  code: `${SITE_HEADER}

// src/components/playing-demo.tsx: goes on by itself from the moment it is seen
type Step = { when: string; name: string; title: string; text: string; end?: string };
export function PlayingDemo({ label, name, detail, amount, steps }: { label: string; name: string; detail: string; amount: string; steps: Step[] }) {
  const [at, setAt] = useState(0), [playing, setPlaying] = useState(false), box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const seen = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setPlaying(true); seen.disconnect(); } }, { threshold: 0.3 });
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setAt((at + 1) % steps.length), at === steps.length - 1 ? 5500 : 3400);
    return () => clearTimeout(timer);
  }, [playing, at, steps.length]);
  const step = steps[at];
  return (
    <section ref={box} aria-label={label} className="min-w-0 rounded-[28px] bg-card p-5 text-card-foreground md:p-7">
      <div className="flex items-center justify-between gap-5 border-b-2 border-dashed border-foreground/25 pb-5"><div><b className="text-[21px] tracking-tight">{name}</b><p>{detail}</p></div><b className="text-[28px] leading-none tracking-[-0.05em] md:text-[34px]">{amount}</b></div>
      <div className="-mx-2 my-4 flex">
        {steps.map(({ when, name: what }, index) => (
          <button key={when} aria-pressed={index === at} onClick={() => { setPlaying(false); setAt(index); }} className="relative grid min-w-0 flex-1 content-start gap-2 overflow-hidden rounded-2xl p-2 pb-3 text-left text-sm leading-tight hover:bg-field-2 aria-pressed:bg-field-1 md:text-[15px]">
            <span className={cn("grid size-6 place-items-center rounded-full border-2 border-foreground", index < at || at === steps.length - 1 ? "bg-foreground text-background" : "opacity-60")}>{(index < at || at === steps.length - 1) && <Check className="size-3.5" strokeWidth={3.5} />}</span>
            <span><b className="block text-[15px] md:text-[17px]">{when}</b>{what}</span>
            {playing && index === at && <i aria-hidden className={cn("absolute inset-x-4 bottom-0 h-[5px] rounded-full origin-left bg-foreground", index === steps.length - 1 ? "animate-[fill_5.5s_linear]" : "animate-[fill_3.4s_linear]")} />}
          </button>
        ))}
      </div>
      <div key={at} aria-live={playing ? "off" : "polite"} className="relative min-h-60 overflow-hidden rounded-[18px] bg-field-2 p-5 text-[17px] text-field-foreground motion-safe:animate-in motion-safe:slide-in-from-bottom-4 motion-safe:fade-in">
        <b className="mb-2 block">{step.title}</b><p>{step.text}</p>
        {step.end && <strong className="absolute right-5 bottom-5 -rotate-6 rounded-2xl border-[5px] border-foreground px-4 py-2 text-[40px] leading-none font-extrabold">{step.end}</strong>}
      </div>
      <button onClick={() => setPlaying(!playing)} className="mt-4 h-11 rounded-full border-2 border-foreground/20 px-5 font-semibold hover:border-foreground">{playing ? "Pause" : "Play"}</button>
    </section>
  );
}
// theme file: @keyframes fill { from { transform: scaleX(0); } to { transform: scaleX(1); } }

// src/components/try-band.tsx: the visitor's own numbers, answered in the headline
type Slider = { name: string; min: number; max: number; step: number; start: number; show: (value: number) => string };
export function TryBand({ sliders, answer, after }: { sliders: Slider[]; answer: (values: number[]) => string; after: string }) {
  const [values, setValues] = useState(sliders.map(({ start }) => start));
  return (
    <section className="bg-foreground py-16 text-card md:py-24">
      <div className="mx-auto grid max-w-[1360px] grid-cols-1 items-end gap-9 px-5 md:px-11 lg:grid-cols-[1.3fr_1fr] lg:gap-[70px]">
        <h2 className="text-[clamp(40px,5.6vw,82px)] leading-[0.98] font-bold tracking-[-0.038em] text-balance"><output className="text-field-1">{answer(values)}</output> {after}</h2>
        <div className="grid gap-7">
          {sliders.map(({ name, min, max, step, show }, index) => (
            <label key={name} className="grid grid-cols-[1fr_auto] gap-2.5 text-[19px]">{name}<b>{show(values[index])}</b>
              <input type="range" min={min} max={max} step={step} value={values[index]} onChange={(event) => setValues(values.map((value, other) => (other === index ? Number(event.target.value) : value)))} className="col-span-2 h-8 w-full cursor-pointer accent-field-1" />
            </label>
          ))}
        </div>
      </div>
    </section>
  );
}

// src/components/prices.tsx
export function Prices({ title, plans }: { title: string; plans: { name: string; price: string; points: string[]; action: string; href: string }[] }) {
  return (
    <section id="prices" className="bg-card py-16 md:py-24">
      <div className="mx-auto max-w-[1360px] px-5 md:px-11">
        <h2 className="text-[clamp(36px,4.4vw,62px)] leading-none font-bold tracking-[-0.036em] text-balance">{title}</h2>
        <div className="mt-11 grid border-y-[3px] border-foreground max-md:divide-y-[3px] md:auto-cols-fr md:grid-flow-col md:divide-x-[3px]">
          {plans.map(({ name, price, points, action, href }, index) => (
            <div key={name} className="border-foreground py-8 md:px-10 md:first:pl-0 md:last:pr-0">
              <h3 className="text-[25px] font-semibold">{name}</h3><strong className="block text-[74px] leading-[1.1] tracking-[-0.06em]">{price}</strong>
              <ul className="mt-4 mb-7 divide-y divide-foreground/15 text-lg">{points.map((point) => <li key={point} className="py-3">{point}</li>)}</ul>
              <a href={href} className={cn("inline-flex h-[54px] items-center rounded-full px-7 text-lg font-semibold whitespace-nowrap", index ? "border-2 border-foreground" : "bg-primary text-primary-foreground")}>{action}</a>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}`,
};
