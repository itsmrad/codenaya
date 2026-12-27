import type { DesignKit } from "./kit";

export const scrollChapters: DesignKit = {
  look: "scroll chapters: a story told by scrolling; a full-screen opener with a giant numeral for each chapter, then one tall drawing that stays and changes with every short passage beside it, a chapter bar that fills while one reads",
  asked: /\b(?:scroll(?:y|ing)?[- ]?(?:telling|story|stories|chapters?)|(?:as|while|when) (?:you|i|they|people|we) scroll|scroll(?:ing)? (?:through|down) (?:a|the|our|my) (?:story|history|timeline|journey)|scroll[- ](?:driven|based)|chapter by chapter|in chapters|long[- ]?(?:read|form)s?|picture book you scroll|immersive (?:story|article|page)|tell(?:s|ing)? (?:a|our|the|my) (?:whole )?story|step by step story)\b/gi,
  subject: /\b(?:explainers?|(?:visual|data|photo) (?:story|essay)|documentary|long ?reads?|annual report|yearly report|impact report|year in review|(?:our|company|family|town|village|club|brand|a) (?:history|story)|history of|story of|how (?:it|we|they) (?:all )?(?:began|started|came to be)|biography|expedition|making of|timeline of)\b/gi,
  site: "only",
  themes: [
    { light: ["#E6EEF1", "#FFFFFF", "#0F2330", "#405663", "#A8221C", "#FFFFFF"], fields: ["#8CC6DE", "#F5BC45", "#F0896A"] },
    { light: ["#F9DDE0", "#FFF7F6", "#2B0F1A", "#66404C", "#8A1A3D", "#FFF3F2"], fields: ["#F59FAE", "#F6CB55", "#97C8A6"] },
    { light: ["#0F1B27", "#1C2B39", "#EFF4F6", "#AEBECA", "#FFC44D", "#1B1200"], fields: ["#7DBBD8", "#FFC44D", "#F1886C"] },
  ],
  modes: "one",
  fonts: { heading: ["Gloock", [400]], text: ["Figtree", [500, 600, 700]] },
  radius: "0rem",
  rules: [
    "Two to five chapters, three to six passages each. A passage is one fact: a title of at most 5 words, 25 to 50 words of text.",
    "The drawing carries the story: every passage moves, adds or takes away one or two layers, never all. The number or year in the figure's corner changes with it and is said in the text too.",
    "The first screen is a Cover: the whole subject in one line of 3 to 8 words, one sentence, one link into chapter 1. After the last chapter one screen says what to do now, with the only button.",
    "Each chapter has its own field colour in opener and figure. No cards, icons or boxes anywhere.",
    "Vary: what the layers show (a building that grows, a map, the bars of a chart), what the corner counts, a photo cut into the opener.",
  ],
  sample: { about: "how a tower on a rock in the sea was built", topic: /\b(?:lighthouse|tower|sea|coast)\b/i, names: [] },
  code: `// src/components/figure.tsx: the drawing that stays. Each shape is drawn once around 0 0 (a cup, a wall, a bar, a boat);
// places holds one entry for each passage: [x, y, size, turn] in a square of 800, or null where it is away.
// Ground first, front last; fill-foreground, fill-card and the fields the chapter does not use, fill-primary for small parts.
// Nothing that matters in the lower left corner: the value stands there.
type Place = [x: number, y: number, size?: number, turn?: number] | null;
export type Layer = { name: string; shape: ReactNode; places: Place[] };
export function Figure({ layers, stage, value, alt }: { layers: Layer[]; stage: number; value: string; alt: string }) {
  return (
    <figure className="relative size-full overflow-hidden">
      <svg viewBox="0 0 800 800" preserveAspectRatio="xMidYMax slice" role="img" aria-label={alt} className="size-full">
        {layers.map(({ name, shape, places }) => {
          const place = places[stage] ?? places.slice(0, stage).findLast(Boolean) ?? places.find(Boolean);
          const [x, y, size = 1, turn = 0] = place ?? [0, 0];
          return <g key={name} style={{ transform: "translate(" + x + "px, " + y + "px) scale(" + size + ") rotate(" + turn + "deg)", opacity: places[stage] ? 1 : 0 }} className="motion-safe:transition-[transform,opacity] motion-safe:duration-1000">{shape}</g>;
        })}
      </svg>
      <figcaption className="absolute bottom-0 left-0 bg-background px-5 pt-2 font-display lining-nums text-[clamp(40px,6.4vw,104px)] leading-[1.15] md:pt-3 md:pr-8 md:pl-10">{value}</figcaption>
    </figure>
  );
}

// src/components/chapter.tsx: opener, then the figure beside its passages; on phones the figure stays on top
export type Passage = { title: string; text: string; value: string; alt: string };
export type ChapterData = { id: string; title: string; line: string; colour: string; layers: Layer[]; passages: Passage[] };
export function Chapter({ number, chapter: { id, title, line, colour, layers, passages } }: { number: number; chapter: ChapterData }) {
  const [stage, setStage] = useState(0), list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The passage that crosses a line at 62% of the screen is the one being read.
    const reader = new IntersectionObserver((seen) => seen.forEach(({ isIntersecting, target }) => { if (isIntersecting) setStage(Number((target as HTMLElement).dataset.stage)); }), { rootMargin: "-62% 0px -37% 0px" });
    list.current?.querySelectorAll("[data-stage]").forEach((passage) => reader.observe(passage));
    return () => reader.disconnect();
  }, []);
  return (
    <section id={id} className="scroll-mt-16">
      <header className={cn("grid min-h-[calc(100svh-64px)] grid-cols-1 content-between gap-x-16 gap-y-8 overflow-hidden px-5 pt-10 pb-12 text-field-foreground md:grid-cols-[auto_1fr] md:content-stretch md:px-10 md:pt-14", colour)}>
        <span aria-hidden className="self-end font-display lining-nums text-[min(72svh,86vw)] leading-[0.72] md:text-[min(108svh,52vw)]">{number}</span>
        <div className="flex flex-col justify-between gap-10">
          <ol className="text-xl leading-snug font-medium max-md:hidden">{passages.map(({ title, value }, index) => <li key={title} className="border-b-2 border-field-foreground/25"><a href={"#" + id + index} className="flex min-h-13 items-center gap-5 underline-offset-4 hover:underline"><b className="min-w-24">{value}</b>{title}</a></li>)}</ol>
          <div><h2 className="font-display text-[clamp(48px,7.4vw,120px)] leading-[0.94] text-balance">{title}</h2><p className="mt-6 max-w-xl text-[22px] leading-snug font-medium md:text-[26px]">{line}</p></div>
        </div>
      </header>
      <div className="lg:grid lg:grid-cols-[1.15fr_1fr]">
        <div className={cn("sticky top-16 z-10 h-[44svh] lg:h-[calc(100svh-64px)]", colour)}><Figure layers={layers} stage={stage} value={passages[stage].value} alt={passages[stage].alt} /></div>
        <div ref={list} className="px-5 md:px-16">
          {passages.map(({ title, text, value }, index) => (
            <div key={title} id={id + index} data-stage={index} className={cn("flex scroll-mt-16 min-h-[56svh] flex-col justify-center py-10 lg:min-h-[92svh]", index !== stage && "text-muted-foreground")}>
              <h3 className="font-display text-[clamp(34px,4.2vw,66px)] leading-none text-balance"><span className="sr-only">{value}: </span>{title}</h3>
              <p className="mt-5 max-w-[30em] text-xl leading-relaxed md:text-2xl md:leading-relaxed">{text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// src/components/chapter-bar.tsx: stays on top, fills while one reads, jumps
export function ChapterBar({ name, chapters }: { name: string; chapters: { id: string; title: string }[] }) {
  const [{ at, done }, setRead] = useState({ at: -1, done: 0 });
  useEffect(() => {
    const look = () => {
      const line = innerHeight * 0.62;
      let next = { at: -1, done: 0 };
      chapters.forEach(({ id }, index) => { const box = document.getElementById(id)?.getBoundingClientRect(); if (box && box.top < line) next = { at: index, done: Math.min(1, (line - box.top) / box.height) }; });
      setRead(next);
    };
    look();
    addEventListener("scroll", look, { passive: true });
    return () => removeEventListener("scroll", look);
  }, [chapters]);
  return (
    <nav aria-label="Chapters" className="sticky top-0 z-30 flex h-16 items-stretch gap-5 bg-background px-5 md:gap-10 md:px-10">
      <a href="#top" className="flex items-center font-display text-xl leading-tight max-md:hidden">{name}</a>
      <ol className="flex flex-1 gap-1.5">{chapters.map(({ id, title }, index) => (
        <li key={id} className={cn("min-w-11", index === Math.max(at, 0) ? "flex-[5] md:flex-1" : "flex-1")}>
          <a href={"#" + id} aria-label={"Chapter " + (index + 1) + ", " + title} aria-current={index === at ? "step" : undefined} className="relative flex h-full items-center gap-2 font-semibold aria-[current]:text-primary">
            {index + 1}<span className={cn("truncate", index !== Math.max(at, 0) && "max-md:hidden")}>{title}</span>
            <i aria-hidden className="absolute inset-x-0 bottom-0 h-1.5 bg-border"><i className="block h-full origin-left bg-primary" style={{ scale: (index < at ? 1 : index === at ? done : 0) + " 1" }} /></i>
          </a>
        </li>
      ))}</ol>
    </nav>
  );
}

// src/components/cover.tsx: the first screen, and the last one with what to do now
export function Cover({ id, title, line, link, children }: { id?: string; title: string; line: string; link: { href: string; label: string }; children: ReactNode }) {
  return (
    <header id={id} className="grid min-h-[calc(100svh-64px)] grid-cols-1 lg:grid-cols-[1.15fr_1fr]">
      {/* DRAW HERE: the whole subject as it is at the end, a square of 800, on a field colour */}
      <div aria-hidden className="relative min-h-[38svh] overflow-hidden bg-field-1 lg:order-last [&_svg]:absolute [&_svg]:inset-0 [&_svg]:size-full">{children}</div>
      <div className="flex flex-col justify-center px-5 py-8 md:px-10">
        <h1 className="font-display text-[clamp(42px,7vw,116px)] leading-[0.94] text-balance">{title}</h1>
        <p className="mt-5 max-w-xl text-xl leading-snug text-muted-foreground md:mt-7 md:text-[22px]">{line}</p>
        <a href={link.href} className="mt-7 inline-flex h-14 items-center gap-3 self-start bg-primary px-8 text-xl font-semibold text-primary-foreground">{link.label}<ArrowDown className="size-5" /></a>
      </div>
    </header>
  );
}`,
};
