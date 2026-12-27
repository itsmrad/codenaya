import type { DesignKit } from "./kit";

export const oldHomepage: DesignKit = {
  look: "old homepage: a sheet of fixed width on a tiled ground, a drawn banner with the name in fat coloured letters, small boxes with coloured title strips, a visitor counter, a guest book, a ring of friends' pages",
  asked: /\b(?:geo ?cities|y2k|web ?1\.0|web ?2\.0|my ?space|(?:19)?90s (?:web(?:site|page)?|internet|home ?page|site|page|blog)|(?:like|from) (?:the )?(?:(?:19)?90s|199\d|200\d)|(?:early|old|vintage|retro|nostalgic)[- ](?:school )?(?:web(?:site|page)?|internet|home ?pages?|blogs?|forums?|portals?|fan ?pages?)|blogs? (?:like )?(?:in|of|from) (?:the )?200\d|guest ?books?|web ?rings?|(?:visitor|hit) counters?|tiled background|indie ?web|small web)\b/gi,
  subject: /\b(?:fan ?(?:page|site|club)s?|personal (?:home ?)?pages?|home ?page (?:about|for) (?:me|my (?:hobby|cat|dog))|about me|guest ?books?|web ?rings?|blog ?rolls?|message boards?|forums?|portals? (?:with|of|for) links|link portals?|link (?:lists?|collections?)|hobby (?:page|site)s?|online diary|web ?logs?)\b/gi,
  site: true,
  themes: [
    { light: ["#FFFFFF", "#F3F8FF", "#10203F", "#475574", "#BE1250", "#FFFFFF"], dark: ["#111C33", "#1C2A47", "#F2F6FF", "#B3C1DC", "#FFD84A", "#111C33"], fields: ["#86D3F5", "#FFE14A", "#FF9FC0", "#B4E676"] },
    { light: ["#FFFBFC", "#FFF0F4", "#33101E", "#6D4252", "#A0123F", "#FFFFFF"], dark: ["#2A101A", "#3D1A28", "#FFEFF3", "#DDB3C0", "#FFB3CB", "#2A101A"], fields: ["#FFA9C4", "#A5E0E8", "#FFE269", "#FF9A76"] },
    { light: ["#FFFFFB", "#F7F8E6", "#1D2410", "#525B3E", "#A32318", "#FFFFFF"], dark: ["#171D0D", "#262E18", "#F6F9E8", "#BFC8A5", "#D5EE73", "#171D0D"], fields: ["#BFE36A", "#FFDF52", "#FFA48A", "#A9D8F2"] },
  ],
  fonts: { heading: ["Caprasimo", [400]], text: ["PT Sans", [400, 700]] },
  radius: "0.375rem",
  rules: [
    "One sheet on a tiled ground that shows on all sides, on phones too.",
    "The name leaves the right third of the scene free, where its main thing stands. Boxes at the left, about as long as the sections at the right.",
    "Every box has a strip in a field colour with its name. Text 17px, links underlined, dates in front.",
    "I speak to you: small true things and dates. The counter counts for real. Under the boxes eight badges, two in a row, h-12 border-2 border-foreground on fields: a 14px line, a bold 16px word, never a known site.",
    "Busy in colour, strict in order: one width, one line weight. Nothing blinks.",
    "Vary: scene, tile, what the boxes hold (now reading, a poll). In a forum the news are the topics, the guest book is the thread; in a portal the boxes hold links.",
  ],
  sample: { about: "one person's page about clouds", topic: /\bclouds?\b/i, names: [] },
  code: `// src/components/home-page.tsx: tile is the shapes of one thing, 100 by 100, no svg tag
const FIELDS = ["bg-field-2", "bg-field-3", "bg-field-4", "bg-field-1"];
type Link = { href: string; label: string };
export function HomePage({ name, line, links, scene, tile, side, children }: { name: string; line: string; links: Link[]; scene: ReactNode; tile: ReactNode; side: ReactNode; children: ReactNode }) {
  return (
    <div className="px-3 py-4 md:px-6 md:py-9">
      <svg aria-hidden className="fixed inset-0 -z-10 size-full bg-field-1 dark:bg-secondary">
        <pattern id="tile" width="300" height="300" patternUnits="userSpaceOnUse" patternTransform="scale(0.55)" className="dark:opacity-30">{tile}<g transform="translate(150 150)">{tile}</g></pattern>
        <rect width="100%" height="100%" fill="url(#tile)" />
      </svg>
      <div className="mx-auto max-w-[1080px] overflow-hidden rounded-lg border-2 border-foreground bg-background">
        <header className="relative flex min-h-56 items-center bg-field-foreground p-5 md:min-h-72 md:p-10">
          {/* DRAW HERE: scene, a wide flat view of the subject */}
          <div className="absolute inset-0">{scene}</div>
          <h1 aria-label={name} className="relative max-w-[10ch] font-display text-[clamp(46px,8.4vw,104px)] leading-[0.95] [paint-order:stroke_fill] [-webkit-text-stroke:12px_var(--field-foreground)]">
            {name.split(" ").map((word, at) => <span key={at} className="mr-[0.25em] inline-block">{[...word].map((letter, index) => <span key={index} style={{ color: "var(--field-" + (1 + ((at + index + 1) % 4)) + ")" }} className="inline-block odd:-rotate-3 even:rotate-3">{letter}</span>)}</span>)}
          </h1>
        </header>
        <p className="flex items-center justify-between gap-4 border-t-2 border-foreground px-5 py-2 text-xl font-bold md:px-10">{line}<ThemeSwitch first="system" /></p>
        <nav className="flex flex-wrap border-y-2 border-foreground">
          {links.map(({ href, label }, index) => <a key={href} href={href} className={cn("grid min-h-12 flex-1 basis-2/5 place-items-center text-lg font-bold text-field-foreground hover:underline md:basis-0", FIELDS[index % 4])}>{label}</a>)}
        </nav>
        <div className="grid grid-cols-1 gap-5 p-4 md:grid-cols-[260px_minmax(0,1fr)] md:p-5">
          <main className="grid content-start gap-5 md:order-2">{children}</main>
          <aside className="grid content-start gap-5">{side}</aside>
        </div>
      </div>
    </div>
  );
}

// src/components/box.tsx: around everything; field 0 to 3
export function Box({ id, title, field, children }: { id?: string; title: string; field: number; children: ReactNode }) {
  return (
    <section id={id} className="overflow-hidden rounded-lg border-2 border-foreground bg-card">
      <h2 className={cn("border-b-2 border-foreground px-4 py-2 font-display text-xl text-field-foreground", FIELDS[field])}>{title}</h2>
      <div className="p-4 text-[17px] leading-relaxed">{children}</div>
    </section>
  );
}

// src/components/visitor-counter.tsx: before = visits in the database, else 0
export function VisitorCounter({ before, label }: { before: number; label: string }) {
  const [count, setCount] = useState(before);
  useEffect(() => {
    if (!sessionStorage.here) localStorage.visits = Number(localStorage.visits ?? 0) + 1;
    sessionStorage.here = "yes";
    setCount(before + Number(localStorage.visits));
  }, [before]);
  return (
    <>
      <p className="mb-2 flex gap-1">{[...String(count).padStart(6, "0")].map((digit, index) => <b key={index} className="flex-1 bg-field-foreground py-1.5 text-center font-mono text-3xl text-[var(--field-2)]">{digit}</b>)}</p>
      {label}
    </>
  );
}

// src/components/guest-book.tsx: stamps are 4 small drawings
type Entry = { name: string; from: string; text: string; date: string; stamp: number };
export function GuestBook({ entries, stamps }: { entries: Entry[]; stamps: ReactNode[] }) {
  const [own, setOwn] = useState<Entry[]>([]), [stamp, setStamp] = useState(0);
  useEffect(() => setOwn(JSON.parse(localStorage.getItem("guest-book") ?? "[]")), []);
  const sign = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = [{ ...Object.fromEntries(new FormData(event.currentTarget)), date: new Date().toLocaleDateString(), stamp } as Entry, ...own];
    localStorage.setItem("guest-book", JSON.stringify(next));
    setOwn(next);
    event.currentTarget.reset();
  };
  const field = "mt-1 w-full rounded-md border-2 border-input bg-background px-3 py-2.5 font-normal";
  return (
    <>
      <form onSubmit={sign} className="grid gap-4 font-bold md:grid-cols-2">
        <label>Your name<input name="name" required className={field} /></label>
        <label>Where you are<input name="from" required className={field} /></label>
        <label className="md:col-span-2">Your words<textarea name="text" required rows={2} className={cn(field, "outline-3 outline-transparent")} /></label>
        <div className="flex gap-2">{stamps.map((drawing, index) => <button key={index} type="button" aria-label={"Stamp " + (index + 1)} aria-pressed={stamp === index} onClick={() => setStamp(index)} className="size-13 rounded-md border-2 border-border p-1 aria-pressed:border-foreground aria-pressed:bg-field-2">{drawing}</button>)}</div>
        <button className="h-13 rounded-lg bg-primary px-6 text-lg text-primary-foreground md:justify-self-end">Sign the book</button>
      </form>
      <ol aria-live="polite">{[...own, ...entries].map((entry, index) => (
        <li key={entry.name + index} className="mt-4 flex gap-4 border-t-2 border-border pt-4">
          <span className={cn("size-14 shrink-0 p-1.5", FIELDS[index % 4])}>{stamps[entry.stamp]}</span>
          <p className="min-w-0 break-words"><b>{entry.name}</b>, {entry.from} <span className="text-muted-foreground">{entry.date}</span><br />{entry.text}</p>
        </li>
      ))}</ol>
    </>
  );
}

// src/components/ring.tsx: pages of friends
export function Ring({ pages }: { pages: (Link & { about: string })[] }) {
  const [at, setAt] = useState(0), { href, label, about } = pages[at];
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <p aria-live="polite"><a href={href} className="font-display text-2xl underline decoration-primary decoration-3">{label}</a><br />{about}</p>
      <button onClick={() => setAt((at + 1) % pages.length)} className="h-11 rounded-lg bg-primary px-5 font-bold text-primary-foreground">Next page, {at + 1} of {pages.length}</button>
    </div>
  );
}`,
};
