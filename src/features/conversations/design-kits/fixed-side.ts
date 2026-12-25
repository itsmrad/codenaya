import type { DesignKit } from "./kit";

export const fixedSide: DesignKit = {
  look: "fixed side: the page is split in two, at the left a full-height field in the main colour that stays, with the name, the chapters as large links and the one action, at the right the chapters scroll by, led by words",
  asked: /\b(?:split (?:page|screen|layout)|two halves|sticky side)\b/gi,
  subject: /\b(?:studio|architects?|consult(?:ing|ants?)|coach(?:ing)?|courses?|school|workshops?|guest ?house|winery|foundation|non-?profit|charity|association|club|portfolio|yoga)\b/gi,
  site: "only",
  themes: [
    { light: ["#FBF7F0", "#FFFFFF", "#241B16", "#63554B", "#7A2E1D", "#FFF1E4"], dark: ["#1A1512", "#28211C", "#F7ECE1", "#C3B2A4", "#F0A285", "#2A120A"], fields: ["#F0C9A4", "#E8D9A8", "#D9D6C4"] },
    { light: ["#FAF6F4", "#FFFFFF", "#26191D", "#66535A", "#5E2036", "#FFEFF2"], dark: ["#1B1417", "#2A2024", "#F8E9ED", "#C7B0B7", "#F0A3B4", "#2A0E17"], fields: ["#F2C4C4", "#EBD9B4", "#DCD5D0"] },
  ],
  fonts: { heading: ["Fraunces", [400, 500, 600]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "0.5rem",
  rules: [
    "On a phone the side is the first screen and the chapters follow. The h1 is the name or one short sentence, clamp(46px,6vw,96px) leading-[0.96].",
    "3 to 5 chapters. A chapter opens with an h2 of clamp(32px,3.6vw,54px), then text at 20px, at most 600px wide, or Rows. One chapter may stand on bg-field-1. No cards, no pictures needed, no top bar; the theme switch ends the last chapter.",
    "Vary: which side stays, what the side holds besides the name (today's hours, the next date), how chapters differ (a list, one large sentence, a form).",
  ],
  sample: { about: "a pottery school", topic: /\b(?:potter|ceramic|clay|school|course)/i, names: [] },
  code: `// src/components/fixed-side.tsx
type Chapter = { id: string; title: string; body: ReactNode; field?: boolean };
export function FixedSide({ name, text, fact, action, chapters }: { name: string; text: string; fact: string; action: { href: string; label: string }; chapters: Chapter[] }) {
  const [at, setAt] = useState(chapters[0]?.id);
  useEffect(() => {
    const seen = new IntersectionObserver((entries) => entries.forEach(({ isIntersecting, target }) => { if (isIntersecting) setAt(target.id); }), { rootMargin: "-45% 0px -50% 0px" });
    document.querySelectorAll("[data-chapter]").forEach((chapter) => seen.observe(chapter));
    return () => seen.disconnect();
  }, []);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[5fr_7fr]">
      <header className="flex min-h-[80dvh] flex-col gap-8 bg-primary px-5 py-8 text-primary-foreground md:px-11 md:py-11 lg:sticky lg:top-0 lg:h-dvh lg:overflow-y-auto">
        <p className="text-base font-medium">{fact}</p>
        <div>
          <h1 className="font-display text-[clamp(46px,6vw,96px)] leading-[0.96] tracking-[-0.03em] text-balance">{name}</h1>
          <p className="mt-6 max-w-[34ch] text-xl leading-normal">{text}</p>
        </div>
        <nav aria-label="On this page" className="mt-auto grid">
          {chapters.map(({ id, title }) => <a key={id} href={"#" + id} aria-current={at === id ? "location" : undefined} className="flex min-h-11 items-center text-[22px] underline-offset-6 transition-[padding] duration-300 hover:underline lg:aria-[current]:pl-5 lg:aria-[current]:font-semibold">{title}</a>)}
        </nav>
        <a href={action.href} className="inline-flex min-h-14 items-center justify-center self-start rounded-lg bg-primary-foreground px-8 text-lg font-semibold text-primary max-md:self-stretch">{action.label}</a>
      </header>
      <main className="min-w-0">
        {chapters.map(({ id, title, body, field }) => (
          <section key={id} id={id} data-chapter className={cn("border-b border-border px-5 py-16 text-xl leading-relaxed md:px-16 lg:py-28", field && "bg-field-1 text-field-foreground")}>
            <h2 className="mb-7 font-display text-[clamp(32px,3.6vw,54px)] leading-[1.05] tracking-[-0.02em] text-balance">{title}</h2>
            {body}
          </section>
        ))}
      </main>
    </div>
  );
}

// src/components/rows.tsx: courses, dishes, dates; a line opens when it has more to say
export function Rows({ rows }: { rows: { name: string; detail: string; more?: string }[] }) {
  return (
    <div className="border-t border-foreground">
      {rows.map(({ name, detail, more }) => {
        const line = <><span className="font-semibold">{name}</span><span className="ml-auto text-right">{detail}</span></>;
        return more
          ? <details key={name} className="group border-b border-border"><summary className="flex cursor-pointer list-none items-baseline gap-5 py-5">{line}<Plus aria-hidden className="size-5 shrink-0 self-center transition-transform duration-300 group-open:rotate-45" /></summary><p className="max-w-[600px] pb-6">{more}</p></details>
          : <p key={name} className="flex items-baseline gap-5 border-b border-border py-5">{line}</p>;
      })}
    </div>
  );
}`,
};
