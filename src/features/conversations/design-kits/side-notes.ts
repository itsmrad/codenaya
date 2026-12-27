import type { DesignKit } from "./kit";

export const sideNotes: DesignKit = {
  look: "annotated page: a very large quiet title, one column of running text, and beside it a wide coloured margin where numbered notes and small figures stand level with the line they belong to; on a phone a note unfolds under its line; contents that mark the place",
  asked: /\b(?:(?:side|margin|foot) ?notes?|marginalia|annotat(?:ed|ions?)|tufte|scholarly|academic(?: (?:paper|style|look|journal))?|text ?book|(?:old |printed |real )?book pages?|manuscripts?|like a (?:book|journal|thesis|paper)|(?:journal|scientific) (?:article|paper)s?|commentar(?:y|ies))\b/gi,
  subject: /\b(?:essays?|(?:research|working|white) papers?|thes[ie]s|dissertations?|(?:academic|scientific|literary) journals?|lecture notes|bibliograph(?:y|ies)|encyclop(?:a?e)dias?|contracts? explained|scriptures?|philosoph(?:y|ers?)|(?:short |natural )?history of|scholars?|professors?)\b/gi,
  site: true,
  themes: [
    { light: ["#F8F7F3", "#FFFFFF", "#1B1A17", "#5B5850", "#8F1D2C", "#FFFFFF"], dark: ["#16171A", "#222428", "#ECE9E1", "#ADA99E", "#F0A79C", "#2A0E0C"], fields: ["#F2DF97", "#F4AE9C", "#CBDCE6"], dimFields: ["#B9A766", "#CB8D7E", "#94A8B4"] },
    { light: ["#F3F5F6", "#FFFFFF", "#15191D", "#535C63", "#A32035", "#FFFFFF"], dark: ["#121619", "#1D2327", "#E6EBED", "#A3AEB4", "#F5A3A3", "#2B0B10"], fields: ["#BBD5E4", "#F6DC84", "#F5B9AE"], dimFields: ["#84A0B0", "#C2AB62", "#C98F84"] },
    { light: ["#F1F0E6", "#FCFBF4", "#1E1D14", "#5A5743", "#6B2E12", "#FFFFFF"], dark: ["#17170F", "#232317", "#EBE9DA", "#AEAB94", "#F2C48F", "#2A1605"], fields: ["#C9D3A8", "#F2C98E", "#E9B9A2"], dimFields: ["#919C70", "#BC9760", "#B58771"] },
  ],
  fonts: { heading: ["Libertinus Serif", [400, 600, 700]] },
  radius: "0.25rem",
  rules: [
    "The title is a plain statement in one to three lines, never bold: size does the work. Running text is 20-21px, 60 to 70 letters a line, notes 17px. No italics, no capitals, no cards.",
    "A note gives a source, a number worked out, a doubt, plain words; 10 to 40 words. Two to four in a section, never two on one line. words are the 2 to 6 words of the text they speak about.",
    "MarginFigure stands in a paragraph without a note, so that notes keep level with their lines; Plate a large one, once or twice on a page.",
    "For an app the texts are the person's own (a recipe, a law, a chapter): a list of titles in place of the contents, and OwnNote at the end of each paragraph.",
    "Vary: what is commented on (an essay, clauses, a recipe step by step, a poem), figures or none.",
  ],
  sample: { about: "an essay on the sea", topic: /\b(?:essays?|tides?)\b/i, names: [] },
  code: `// src/components/note.tsx: used inside running text. On a wide screen it stands in the margin level with its line, below lg it opens under the line
// Adapted from Tufte CSS 1.8.0 (MIT, © 2014 Dave Liepmann)
const MARGIN = "bg-field-1 text-[17px] leading-snug text-field-foreground dark:bg-card dark:text-foreground max-lg:my-3 max-lg:p-4 lg:float-right lg:clear-right lg:mt-1 lg:-mr-90 lg:mb-7 lg:w-75";
export function Note({ n, words, children }: { n: number; words: string; children: ReactNode }) {
  const [open, setOpen] = useState(false), last = words.lastIndexOf(" ") + 1;
  return (
    <span className="group">
      <span className="underline decoration-primary decoration-dotted underline-offset-[0.25em] group-hover:bg-field-2 group-hover:text-field-foreground">{words.slice(0, last)}<span className="whitespace-nowrap">{words.slice(last)}
        <button aria-label={"Note " + n} aria-expanded={open} aria-controls={"note" + n} onClick={() => setOpen(!open)} className="-mx-2 -my-4 inline-grid size-11 place-items-center align-middle lg:-mx-4">
          <span className="text-[15px] leading-none font-bold max-lg:grid max-lg:size-6 max-lg:place-items-center max-lg:rounded-full max-lg:bg-primary max-lg:text-primary-foreground lg:-translate-y-1.5 lg:text-primary">{n}</span>
        </button>
      </span></span>
      <span id={"note" + n} role="note" className={cn(MARGIN, "max-lg:float-left max-lg:w-full lg:block", open ? "block lg:underline" : "hidden")}><b className="mr-2">{n}</b>{children}</span>
    </span>
  );
}

// src/components/margin-figure.tsx: first in its paragraph. DRAW HERE: one thing it names, in lines
export function MarginFigure({ caption, children }: { caption: string; children: ReactNode }) {
  return <span role="figure" aria-label={caption} className={cn(MARGIN, "block")}><span className="mb-3 block">{children}</span>{caption}</span>;
}

// src/components/plate.tsx: between two paragraphs, its caption in the margin
export function Plate({ name, caption, children }: { name: string; caption: string; children: ReactNode }) {
  return <figure className="my-10"><figcaption className={MARGIN}><b>{name}</b> {caption}</figcaption><div className="rounded-lg border border-border bg-card p-3">{children}</div></figure>;
}

// src/components/own-note.tsx: for apps, at the end of a paragraph; kept on this device
export function OwnNote({ id }: { id: string }) {
  const [text, setText] = useState<string>();
  useEffect(() => setText(localStorage.getItem("note-" + id) || undefined), [id]);
  if (text === undefined) return <button onClick={() => setText("")} className="ml-2 inline-flex min-h-11 items-center gap-1.5 text-[17px] font-semibold text-primary underline-offset-4 hover:underline"><Plus className="size-4" />Your note</button>;
  return <span className={cn(MARGIN, "block max-lg:w-full")}><textarea value={text} autoFocus={!text} rows={4} aria-label="Your note" onChange={(event) => { setText(event.target.value); localStorage.setItem("note-" + id, event.target.value); }} className="w-full border-2 border-current bg-transparent p-3 outline-3 outline-transparent" /></span>;
}

// src/components/paper-head.tsx
export function PaperHead({ name, links, title, by, cite }: { name: string; links: { href: string; label: string }[]; title: string; by: string; cite?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <header className="mx-auto max-w-[1340px] px-5 md:px-10">
      <div className="flex items-center gap-7 border-b border-foreground py-3 text-lg">
        <a href="#" className="mr-auto flex min-h-11 items-center leading-tight font-semibold">{name}</a>
        {links.map(({ href, label }) => <a key={href} href={href} className="hidden min-h-11 items-center underline-offset-4 hover:underline md:flex">{label}</a>)}
        <ThemeSwitch first="system" />
      </div>
      <h1 className="max-w-[13em] pt-12 text-[clamp(44px,7.4vw,108px)] leading-[0.96] font-normal tracking-[-0.025em] text-balance md:pt-20">{title}</h1>
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 pt-8 pb-10 text-lg md:pb-14">
        <p>{by}</p>
        {cite && <button onClick={() => navigator.clipboard.writeText(cite).then(() => setCopied(true), () => setCopied(false))} className="h-11 rounded-lg bg-primary px-5 font-semibold text-primary-foreground">{copied ? "Copied" : "Copy the citation"}</button>}
      </div>
    </header>
  );
}

// src/components/paper.tsx: under the head: contents, text and the margin
type Part = { id: string; title: string };
function Contents({ parts }: { parts: Part[] }) {
  const [at, setAt] = useState(parts[0].id), [open, setOpen] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver((seen) => seen.forEach(({ isIntersecting, target }) => isIntersecting && setAt(target.id)), { rootMargin: "-20% 0px -70%" });
    parts.forEach(({ id }) => { const part = document.getElementById(id); if (part) watch.observe(part); });
    return () => watch.disconnect();
  }, [parts]);
  return (
    <nav aria-label="Contents" className="sticky top-0 z-10 self-start border-y border-foreground bg-background text-lg max-xl:-mx-5 max-xl:px-5 md:max-xl:-mx-10 md:max-xl:px-10 xl:border-0 xl:bg-transparent xl:pt-12">
      <button aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center justify-between gap-4 text-left font-semibold xl:hidden">{parts.find(({ id }) => id === at)?.title}<ChevronDown className={cn("size-5 shrink-0", open && "rotate-180")} /></button>
      <ol className={cn("pb-4 xl:block", !open && "hidden")}>{parts.map(({ id, title }) => <li key={id}><a href={"#" + id} aria-current={id === at ? "true" : undefined} onClick={() => setOpen(false)} className="flex min-h-11 items-center border-l-2 border-transparent py-2 pl-4 leading-tight text-muted-foreground hover:text-foreground aria-[current=true]:border-primary aria-[current=true]:font-semibold aria-[current=true]:text-foreground">{title}</a></li>)}</ol>
    </nav>
  );
}
export function Paper({ parts, children }: { parts: Part[]; children: ReactNode }) {
  return (
    <div className="overflow-x-clip border-t border-foreground">
      <div className="mx-auto max-w-[1340px] px-5 md:px-10 xl:grid xl:grid-cols-[200px_minmax(0,1fr)] xl:gap-15">
        <Contents parts={parts} />
        <article className="relative py-12 text-xl leading-[1.65] md:text-[21px] lg:pr-90">
          <i aria-hidden className="absolute inset-y-0 -right-[50vw] left-[calc(100%-330px)] bg-field-1 max-lg:hidden dark:bg-card" />
          <div className="relative flow-root">{children}</div>
        </article>
      </div>
    </div>
  );
}`,
};
