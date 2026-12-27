import type { DesignKit } from "./kit";

export const coverIssue: DesignKit = {
  look: "magazine issue: a cover in one strong colour, the name from edge to edge, a cut-out figure in front of it, cover lines of very different sizes at both sides, then contents with large page numbers and an open magazine whose pages turn",
  asked: /\b(?:(?:magazine|fashion|glossy|front) cover|cover (?:story|stories|lines?|star|model)|magazine(?:[- ](?:style|look|layout|spread|page|issue))?|editorial|glossy|(?:facing|opposite|double) pages?|double[- ]page|(?:two|2)[- ]page(?: spread)?|centre ?fold|look ?books?|high fashion|runway (?:look|style|feel|show)|fashion week|drop ?caps?|pull ?quotes?|big first letter)\b/gi,
  subject: /\b(?:magazines?|look ?books?|quarterly|periodical|fashion (?:label|brand|designer|house|week|stud(?:y|io))|clothing (?:label|line|brand)|(?:new|season(?:'s|al)?|spring|summer|autumn|winter) collection|long ?reads?|feature stor(?:y|ies)|literary (?:journal|review)|stylists?|print issue|back issues)\b/gi,
  site: "only",
  themes: [
    { light: ["#F6F4F5", "#FFFFFF", "#1D0F14", "#65535A", "#C4102F", "#FFF1F1"], fields: ["#F7A9B8", "#F6C944", "#A5CBE3"] },
    { light: ["#FFDDE5", "#FFF6F8", "#1B0F13", "#68454F", "#1B0F13", "#FFD640"], fields: ["#FF8DA3", "#FFD640", "#96D0C4"] },
    { light: ["#E3EDF3", "#FAFCFD", "#10191F", "#46565F", "#C23E0B", "#FFFAF0"], fields: ["#F8B938", "#90BDD6", "#F3A184"] },
  ],
  modes: "one",
  fonts: { heading: ["Bodoni Moda", [500, 700, 900]], text: ["Jost", [400, 500, 600, 700]] },
  radius: "0.25rem",
  rules: [
    "Masthead: 3 to 10 letters, the strongest of a longer name, which then stands whole in strap; strap says plainly what this is.",
    "The figure hides the lower third of two letters at most, on phones too; nothing lies on its face. Cover lines hold facts.",
    "A story: 90 to 200 words, one quote, one large drawing or photo that fills its page, else the quote does.",
    "Headings font-display from 26px, text 18px. No cards or pills. Last the back cover, a band in the same colour: the next issue, one button, facts in a row.",
    "Vary: the figure (a person, a coat, a fish, a chair). A lookbook has pieces and prices.",
  ],
  sample: { about: "a quarterly about winter clothes", topic: /\b(?:magazine|fashion|cloth(?:es|ing)|look ?book)\b/i, names: [] },
  code: `// src/components/cover.tsx
export type Story = { page: number; title: string; line: string; by: string; text: string[]; quote: string; picture?: ReactNode; caption?: string };
type Pages = { stories: Story[]; onOpen: (index: number) => void };
const FIELDS = ["bg-field-1", "bg-field-2", "bg-field-3"];
// From edge to edge: its letters are measured
function Masthead({ word }: { word: string }) {
  const box = useRef<HTMLHeadingElement>(null), [size, setSize] = useState(90);
  useEffect(() => {
    const fit = () => {
      const name = box.current!, letters = [...name.children].reduce((sum, letter) => sum + letter.getBoundingClientRect().width, 0);
      setSize(Math.min((parseFloat(getComputedStyle(name).fontSize) * name.clientWidth) / letters, 460));
    };
    document.fonts.ready.then(fit);
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, [word]);
  return <h1 ref={box} aria-label={word} style={{ fontSize: size, marginBottom: size * -0.17 }} className="flex justify-between font-display leading-[0.86] font-bold uppercase">{[...word].map((letter, index) => <span key={index} aria-hidden>{letter}</span>)}</h1>;
}
export function Cover({ word, strap, issue, price, stories, onOpen, children }: Pages & { word: string; strap: string; issue: string; price: string; children: ReactNode }) {
  const lines = (from: number) => stories.slice(from, from + 2).map((story, index) => (
    <button key={story.page} onClick={() => onOpen(from + index)} className="group block text-left">
      <b className={cn(index ? "text-[28px]" : from ? "text-[clamp(36px,3.6vw,56px)]" : "text-[clamp(46px,5vw,78px)]", "block font-display leading-[0.95] font-bold text-balance group-hover:underline")}>{story.title}</b>
      <span className="mt-3 block text-lg leading-snug">{story.line} <b className="whitespace-nowrap">Page {story.page}</b></span>
    </button>
  ));
  return (
    <header className="flex min-h-[min(100svh,66vw)] flex-col bg-primary px-5 pt-4 text-primary-foreground lg:px-10">
      <p className="flex flex-wrap justify-between gap-x-8 pb-3 text-lg font-medium"><span>{strap}</span><span>{issue}</span></p>
      <Masthead word={word} />
      <div className="relative grid flex-1 gap-x-8 lg:grid-cols-[1fr_minmax(0,40%)_1fr]">
        {/* DRAW HERE as children: the figure without any ground: svg viewBox 0 0 600 760, className size-full, preserveAspectRatio xMidYMax meet; one person, animal or thing, head at the top centre, cut by the lower edge, 10 to 20 flat shapes in fill-field-1 to 3. Or a cut-out photo */}
        <div className="relative h-[440px] lg:order-2 lg:h-auto"><div className="absolute -inset-x-5 inset-y-0">{children}</div></div>
        <div className="flex flex-col justify-end gap-8 py-8 lg:pt-40">{lines(0)}</div>
        <div className="flex flex-col justify-end gap-8 pb-8 lg:order-3 lg:pt-40">
          {lines(2)}
          <p className="flex items-end justify-between bg-card p-4 text-lg font-semibold text-card-foreground">{price}<span aria-hidden className="flex h-12 gap-[3px]">{[..."13122131421132213"].map((width, index) => <i key={index} style={{ width: width + "px" }} className="bg-foreground" />)}</span></p>
        </div>
      </div>
    </header>
  );
}

// src/components/contents.tsx
export function Contents({ title, stories, onOpen }: Pages & { title: string }) {
  const [seen, setSeen] = useState(0);
  return (
    <section className="mx-auto grid max-w-[1360px] gap-x-20 gap-y-8 px-5 py-16 lg:grid-cols-[5fr_7fr] lg:px-10 lg:py-24">
      <div>
        <h2 className="font-display text-[clamp(52px,7vw,104px)] leading-[0.9] font-bold">{title}</h2>
        <div aria-hidden className={cn("relative mt-12 hidden h-[540px] lg:block", stories[seen].picture && FIELDS[seen % 3])}>
          {stories[seen].picture}
          <b className="absolute -right-8 -bottom-8 bg-primary px-6 pt-5 pb-6 font-display text-[130px] leading-[0.8] font-bold text-primary-foreground">{stories[seen].page}</b>
        </div>
      </div>
      <ol className="divide-y divide-border border-y border-border">
        {stories.map((story, index) => (
          <li key={story.page}><button onClick={() => onOpen(index)} onPointerEnter={() => setSeen(index)} onFocus={() => setSeen(index)} className="group grid w-full grid-cols-[80px_1fr] items-baseline gap-x-4 py-6 text-left lg:grid-cols-[140px_1fr]">
            <b className="font-display text-[clamp(44px,5.6vw,80px)] leading-[0.8] whitespace-nowrap text-primary">{story.page}</b>
            <span><b className="block font-display text-[clamp(28px,2.9vw,42px)] leading-[1.02] text-balance group-hover:underline">{story.title}</b><span className="mt-2 block text-lg text-muted-foreground">{story.line}</span></span>
          </button></li>
        ))}
      </ol>
    </section>
  );
}

// src/components/spread.tsx: the app keeps open; a cover line sets it and scrolls to #spread
// theme file: @keyframes turn { from { transform: perspective(2200px) rotateY(var(--from)); } }
export function Spread({ name, stories, open, onOpen }: Pages & { name: string; open: number }) {
  const [step, setStep] = useState(1), story = stories[open];
  const go = (by: number) => { if (stories[open + by]) { setStep(by); onOpen(open + by); } };
  useEffect(() => {
    const keys = ({ key, target }: KeyboardEvent) => {
      const by = { ArrowRight: 1, ArrowLeft: -1 }[key];
      if (by && !(target as HTMLElement).closest("input, textarea")) go(by);
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  });
  const falls = "motion-safe:animate-[turn_.5s_ease-out]", folio = "absolute inset-x-5 bottom-0 flex h-14 items-center justify-between text-base font-semibold lg:inset-x-14";
  const turn = "flex min-h-14 items-center gap-3 text-lg font-semibold hover:underline";
  return (
    <section id="spread" aria-label={name} className="bg-secondary px-3 py-10 lg:px-10 lg:py-20">
      <article aria-live="polite" className="mx-auto grid max-w-[1320px] rounded-md bg-card text-card-foreground lg:min-h-[800px] lg:grid-cols-2">
        <div key={"left" + open} className={cn("relative z-10 flex min-h-[580px] origin-right flex-col bg-card pb-14 [--from:88deg]", step > 0 && falls)}>
          <div className={cn("relative flex-1", story.picture ? FIELDS[open % 3] : "grid items-center bg-primary p-7 text-primary-foreground lg:p-14")}>
            {story.picture && <div className="absolute inset-0 overflow-hidden">{story.picture}</div>}
            <blockquote className={cn("font-display font-bold text-balance", story.picture ? "absolute right-0 bottom-0 max-w-[430px] bg-primary p-6 text-3xl text-primary-foreground lg:-right-9 lg:bottom-12 lg:p-8 lg:text-4xl" : "text-[clamp(44px,5.2vw,80px)] leading-none")}>{story.quote}</blockquote>
          </div>
          <p className={folio}>{story.page}<span>{story.caption}</span></p>
        </div>
        <div key={"right" + open} className={cn("relative flex origin-left flex-col bg-card px-5 pt-8 pb-20 [--from:-88deg] lg:border-l lg:border-border lg:px-14 lg:pt-14", step < 0 && falls)}>
          <h2 className="font-display text-[clamp(40px,4.9vw,76px)] leading-[0.94] font-bold text-balance">{story.title}</h2>
          <p className="mt-6 text-[23px] leading-snug font-medium">{story.line}</p><p className="mt-3 text-lg text-muted-foreground">{story.by}</p>
          <div className="mt-auto pt-9 text-[19px] leading-[1.6] lg:columns-2 lg:gap-9">{story.text.map((part, index) => <p key={index} className={index ? "indent-6" : "first-letter:float-left first-letter:mr-3 first-letter:font-display first-letter:text-[108px] first-letter:leading-[0.74] first-letter:font-bold first-letter:text-primary"}>{part}</p>)}</div>
          <p className={folio}><span>{name}</span>{story.page + 1}</p>
        </div>
      </article>
      <nav aria-label="Turn the page" className="mx-auto mt-5 flex max-w-[1320px] justify-between gap-6">
        {open > 0 && <button onClick={() => go(-1)} className={cn(turn, "text-left")}><ArrowLeft className="size-6 shrink-0" />{stories[open - 1].title}</button>}
        {stories[open + 1] && <button onClick={() => go(1)} className={cn(turn, "ml-auto text-right")}>{stories[open + 1].title}<ArrowRight className="size-6 shrink-0" /></button>}
      </nav>
    </section>
  );
}`,
};
