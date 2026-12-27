import type { DesignKit } from "./kit";

export const docsShelf: DesignKit = {
  look: "docs with doors: one plain question over a row of tall coloured doors, one per topic; the pressed one swings open on its pages. Inside, its colour fills the page head and step numbers, a tree marks what is read, boxes to copy",
  asked: /\b(?:docs?[- ](?:style|look|like|site|layout|theme)|documentation (?:style|look|site|layout|theme)|like (?:a |the |good |proper )?(?:docs|documentation|handbook|manual)|help cent(?:er|re) (?:style|look)|side ?bar tree|contents? tree)\b/gi,
  subject: /\b(?:docs|documentation|help (?:cent(?:er|re)|pages)|knowledge ?base|hand ?books?|wikis?|api (?:reference|guide|portal)|(?:user|owner'?s?|staff|instruction|training|developer) (?:manuals?|guides?)|manuals|how-?to (?:guides?|library|pages?)|tutorials|(?:online|self-paced|video|e-?learning) courses?|course (?:material|site|pages)|onboarding guide)\b/gi,
  site: true,
  themes: [
    { light: ["#FFFFFF", "#F4F3F0", "#16161A", "#575760", "#B3123F", "#FFFFFF"], fields: ["#FFCB2E", "#86CDF5", "#FF9F8A", "#A9DB8B"] },
    { light: ["#E9F1F6", "#FFFFFF", "#0F1D28", "#475764", "#A5231B", "#FFFFFF"], fields: ["#FF8E72", "#FFD75E", "#5FCBD0", "#F6B3CE"] },
    { light: ["#FFE98A", "#FFF7D1", "#191607", "#544C1E", "#191607", "#FFE98A"], fields: ["#FF9CB8", "#7CC8F2", "#FFFFFF", "#A8D672"] },
  ],
  modes: "one",
  fonts: { heading: ["Red Hat Display", [800, 900]], text: ["Red Hat Text", [400, 600, 700]] },
  radius: "0.75rem",
  rules: [
    "Start page: h1 is one plain question, clamp(44px,6.4vw,96px) font-display font-black, then Search, Doors, then the questions asked most as large links.",
    "Other pages: header with name and Search (md:w-80), then Tree (290px, sticky) and Article. Below lg a menu button opens the Tree in a Sheet, side left, key={at}.",
    "3 to 5 topics of one or two short words, two or more pages each. A box holds code, a letter, a mixture.",
    "Vary: the drawings, what a box holds; a course has weeks as doors.",
  ],
  sample: { about: "a handbook", topic: /\b(?:docs|documentation|handbook)\b/i, names: [] },
  code: `// src/content/topics.tsx: page id "pay", part id "pay/refund", colour bg-field-1 to 4. art: DRAW HERE one thing of the topic, 3 to 6 flat shapes in fill-field-foreground, details in another field
export type Page = { id: string; title: string; line: string; parts: { id: string; title: string; text: string; steps?: string[]; copy?: string; note?: string }[] };
export type Topic = { name: string; colour: string; art: ReactNode; pages: Page[] };

// src/components/use-address.ts: the id after # in the address, "" is the start page
export function useAddress() {
  const [at, setAt] = useState("");
  useEffect(() => { const read = () => setAt(location.hash.slice(1)); read(); addEventListener("hashchange", read); return () => removeEventListener("hashchange", read); }, []);
  useEffect(() => { const part = document.getElementById(at); if (part) part.scrollIntoView(); else scrollTo(0, 0); }, [at]);
  return at;
}

// src/components/search.tsx: once on each screen, the key / opens it
export function Search({ topics }: { topics: Topic[] }) {
  const [open, setOpen] = useState(false), [words, setWords] = useState("");
  useEffect(() => {
    const press = (event: globalThis.KeyboardEvent) => { if (event.key === "/" && !(event.target as HTMLElement).matches("input, textarea")) { event.preventDefault(); setOpen(true); } };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);
  const asked = words.trim().toLowerCase();
  const found = topics.flatMap(({ pages }) => pages).flatMap(({ title, parts }) => parts.map((part) => ({ ...part, page: title }))).filter((part) => asked && Object.values(part).join(" ").toLowerCase().includes(asked));
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="flex h-14 w-full max-w-[620px] items-center gap-3 rounded-xl border-2 border-input bg-card px-4 text-lg"><SearchIcon className="size-5" />Search<kbd className="ml-auto rounded-md bg-foreground px-2.5 font-bold text-background max-md:hidden">/</kbd></DialogTrigger>
      <DialogContent className="top-4 block max-h-[80dvh] translate-y-0 overflow-y-auto sm:max-w-2xl">
        <DialogTitle className="text-2xl">Search</DialogTitle>
        <input value={words} onChange={(event) => setWords(event.target.value)} aria-label="Search" className="my-4 h-14 w-full rounded-xl border-2 border-input px-4 text-xl" />
        <p role="status">{asked && !found.length && "Nothing found"}</p>
        {found.map(({ id, title, text, page }) => <a key={id} href={"#" + id} onClick={() => setOpen(false)} className="block border-t border-border p-3 text-lg hover:bg-secondary"><b className="block text-xl">{title}</b>{page}: {text}</a>)}
      </DialogContent>
    </Dialog>
  );
}

// src/components/doors.tsx: on a phone a door is a wide bar
export function Doors({ topics }: { topics: Topic[] }) {
  const [open, setOpen] = useState(topics[0]);
  return (
    <div style={{ "--doors": topics.map((topic) => (topic === open ? "2fr" : "1fr")).join(" ") } as CSSProperties} className="grid gap-3 border-b-8 border-foreground md:h-[430px] md:grid-cols-(--doors) md:gap-5">
      {topics.map((topic) => (
        <section key={topic.name} className="relative rounded-t-2xl bg-sidebar text-sidebar-foreground md:[perspective:1100px]">
          <button aria-expanded={topic === open} onClick={() => setOpen(topic)} className={cn("flex w-full items-center justify-between rounded-t-xl p-5 text-left text-field-foreground md:absolute md:inset-0 md:origin-left md:flex-col motion-safe:transition-transform motion-safe:duration-500", topic.colour, topic === open ? "md:[transform:rotateY(68deg)]" : "md:hover:[transform:rotateY(14deg)]")}>
            <b className="w-full font-display text-3xl leading-none font-black md:text-4xl">{topic.name}</b>
            <span aria-hidden className="size-16 shrink-0 md:size-44">{topic.art}</span>
            <i aria-hidden className="absolute top-1/2 right-4 size-5 rounded-full bg-field-foreground max-md:hidden" />
          </button>
          {topic === open && <div className="p-5 md:ml-[44%]">{topic.pages.map(({ id, title }) => <a key={id} href={"#" + id} className="flex min-h-14 items-center border-b text-xl leading-tight font-semibold hover:underline">{title}</a>)}</div>}
        </section>
      ))}
    </div>
  );
}

// src/components/tree.tsx: the marker slides to what is read
// Adapted from Mantine UI 1375044 (MIT, © 2022 Vitaly Rtischev)
export function Tree({ topics, page }: { topics: Topic[]; page: Page }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const read = () => setNow(Math.max(0, page.parts.filter(({ id }) => document.getElementById(id)!.getBoundingClientRect().top < innerHeight * scrollY / (document.body.scrollHeight - innerHeight)).length - 1));
    read();
    addEventListener("scroll", read);
    return () => removeEventListener("scroll", read);
  }, [page]);
  return topics.map(({ name, colour, pages }) => (
    <details key={name} open={pages.includes(page)} className="border-b border-border">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 text-lg font-bold"><i aria-hidden className={cn("h-7 w-5 rounded-t-md", colour)} />{name}</summary>
      {pages.map((one) => one !== page ? <a key={one.id} href={"#" + one.id} className="ml-8 flex min-h-11 items-center px-3 hover:underline">{one.title}</a> : (
        <div key={one.id} className="ml-8">
          <a href={"#" + one.id} aria-current="page" className={cn("flex min-h-11 items-center rounded-lg px-3 font-bold text-field-foreground", colour)}>{one.title}</a>
          <div className="relative my-2 ml-3 border-l-2 border-border">
            <i aria-hidden style={{ transform: "translateY(" + now * 44 + "px)" }} className="absolute -left-1 h-11 w-1.5 bg-primary motion-safe:transition-transform" />
            {one.parts.map(({ id, title }, index) => <a key={id} href={"#" + id} aria-current={index === now} className="block h-11 truncate pl-4 leading-11 aria-[current=true]:font-bold">{title}</a>)}
          </div>
        </div>
      ))}
    </details>
  ));
}

// src/components/article.tsx
function CopyBox({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="rounded-xl bg-sidebar px-5 pt-5 pb-2 text-sidebar-foreground"><pre className="font-mono text-base whitespace-pre-wrap">{text}</pre><button onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))} className="mt-3 h-11 font-semibold underline">{copied ? "Copied" : "Copy"}</button></div>;
}
export function Article({ page, topic: { colour, art }, back, next }: { page: Page; topic: Topic; back?: Page; next?: Page }) {
  return (
    <article className="min-w-0 text-lg">
      <header className={cn("flex items-end justify-between rounded-xl px-5 pt-10 pb-8 text-xl text-field-foreground md:px-10 md:text-2xl", colour)}><div><h1 className="mb-5 font-display text-[clamp(44px,6.4vw,96px)] leading-[0.92] font-black tracking-tight">{page.title}</h1>{page.line}</div><span aria-hidden className="size-44 shrink-0 max-xl:hidden">{art}</span></header>
      {page.parts.map(({ id, title, text, steps, copy, note }) => (
        <section key={id} id={id} className="grid items-start gap-8 pt-14 xl:grid-cols-[minmax(0,1fr)_400px]">
          <div>
            <h2 className="mb-3 font-display text-4xl font-black">{title}</h2>
            <p>{text}</p>
            <ol>{steps?.map((step, index) => <li key={step} className="mt-5 flex items-center gap-6 text-xl md:text-2xl"><b aria-hidden className={cn("w-16 shrink-0 rounded-t-xl pt-6 pb-1 text-center font-display text-6xl leading-none font-black text-field-foreground", colour)}>{index + 1}</b>{step}</li>)}</ol>
          </div>
          {(copy || note) && <div className="grid gap-4">{copy && <CopyBox text={copy} />}{note && <p className="flex gap-4 rounded-xl bg-primary p-5 text-primary-foreground"><TriangleAlert className="size-6 shrink-0" />{note}</p>}</div>}
        </section>
      ))}
      {next && <a href={"#" + next.id} className="mt-16 flex justify-between rounded-xl bg-foreground p-6 font-display text-4xl font-black text-background">{next.title}<ArrowRight className="size-9 shrink-0" /></a>}
      {back && <a href={"#" + back.id} className="mt-3 inline-flex min-h-11 items-center underline">Back to {back.title}</a>}
    </article>
  );
}`,
};
