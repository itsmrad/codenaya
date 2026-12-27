import type { DesignKit } from "./kit";

export const swissGrid: DesignKit = {
  look: "swiss grid: a typographic poster as a page on a strict grid of 12 columns, a huge flush-left headline over 8 of them, one bold geometric form cut by the edge, much empty space, a programme that hangs from thin rules, each entry in the column of its kind",
  asked: /\b(?:swiss|international(?: typographic)? style|typographic (?:poster|grid|layout|page)|bauhaus|modernist|modernism|de stijl|constructivist|helvetica|akzidenz|geometric (?:poster|shapes?|forms?)|grid poster|(?:strict|visible|column) grid|flush[- ]left|festival grid)\b/gi,
  subject: /\b(?:architects?|architecture|design (?:conference|week|school|museum)|exhibitions?|biennale|concert (?:hall|series|programme)|orchestra|lectures?|symposium|typograph(?:y|er|ic)|type foundry|kunsthalle)\b/gi,
  site: true,
  themes: [
    { light: ["#FFFFFF", "#F0F0EE", "#0B0B0B", "#55554F", "#D5101C", "#FFFFFF"], dark: ["#0C0C0C", "#1B1B1A", "#F6F6F4", "#ABABA5", "#FF5A4F", "#1C0302"], fields: ["#FFD60A", "#FF6F61"] },
    { light: ["#FFD400", "#FFE55E", "#0B0B0B", "#3D3600", "#0B0B0B", "#FFD400"], dark: ["#0B0B0B", "#1D1C16", "#FFF6C9", "#B8B08A", "#FFD400", "#0B0B0B"], fields: ["#FFFFFF", "#FF7557"] },
    { light: ["#CBDDEA", "#E1ECF4", "#0A1016", "#374652", "#BF0F2C", "#FFFFFF"], dark: ["#0A1219", "#182530", "#EAF3FA", "#A2B4C2", "#FF6B6B", "#22040A"], fields: ["#FFFFFF", "#FFCB2E"] },
  ],
  fonts: { heading: ["Inter Tight", [500, 600, 700]], text: ["Inter Tight", [400, 500, 600]] },
  radius: "0rem",
  rules: [
    "Everything starts on one of 12 columns and is flush left. No centred text, no boxes, no shadows, no icons but the small mark on a row.",
    "One form per page, larger than anything else and cut by the right edge; words and buttons never lie on it. No second drawing, no pattern, never concentric rings: they are a known shop's sign.",
    "The h1 names the thing itself over 8 columns; a given headline is never shortened. Three sizes only: headline, 28px titles and numerals of 44px, 18px text in columns of 3 or 4.",
    "At least a third of the first screen stays empty, between the headline and the foot with date, place and the button.",
    "Entries have two to three kinds, each a column; one press on a kind shows it alone. With more than 10 entries the row of kinds stays: sticky top-0 bg-background. On phones the kind stands under the title.",
    "An app starts with the Programme under a one-line head: numeral = hour, amount or count in at most 5 signs, its unit goes into the text. The PosterHead is for sites.",
    "Vary: the form (circle, quarters, bar, half, a cropped outline of the subject), what the numerals count, which field the Figure stands on.",
  ],
  sample: { about: "a season of concerts", topic: /\b(?:concerts?|season|music)\b/i, names: [] },
  code: `// src/components/form.tsx: the one form, a circle, two quarters, a slanted bar or a half; or draw another as plain as these from the subject, never rings
export function Form({ shape, className }: { shape: "circle" | "quarters" | "bar" | "half"; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={cn("pointer-events-none aspect-square overflow-visible fill-primary", className)}>
      {shape === "circle" && <circle cx="50" cy="50" r="50" />}
      {shape === "quarters" && <><path d="M50 0v50H0A50 50 0 0150 0z" /><path d="M50 50v50H0A50 50 0 0150 50z" /></>}
      {shape === "bar" && <path d="M42-45h30L42 260H12z" />}
      {shape === "half" && <path d="M50 0a50 50 0 000 100z" />}
    </svg>
  );
}

// src/components/poster-head.tsx
const GRID = "grid grid-cols-1 gap-x-6 px-5 md:grid-cols-12 md:px-10";
type Link = { href: string; label: string };
export function PosterHead({ name, links, title, line, facts, action, shape, corner }: { name: string; links: Link[]; title: string; line: string; facts: { label: string; value: string }[]; action: Link; shape: "circle" | "quarters" | "bar" | "half"; corner?: ReactNode }) {
  // The longest word fills the 8 columns; a long title gets smaller type.
  const fit = { "--fit": "min(" + 100 / Math.max(6, title.length ** 0.5 * 1.1, ...title.split(" ").map((word) => word.length)) + "vw," + 100 / title.length ** 0.5 + "dvh)" } as React.CSSProperties;
  return (
    <header className="relative flex min-h-[min(100dvh,960px)] flex-col overflow-hidden">
      <Form shape={shape} className="absolute right-0 bottom-[4vw] w-[92vw] translate-x-1/2 md:top-[min(9vw,130px)] md:bottom-auto md:w-[min(50vw,740px)]" />
      <div className={cn(GRID, "relative grid-cols-[1fr_auto] items-center py-4 text-lg font-semibold")}>
        <a href="#" className="flex min-h-11 items-center leading-tight md:col-span-4">{name}</a>
        {links.map(({ href, label }) => <a key={href} href={href} className="hidden min-h-11 items-center underline-offset-4 hover:underline md:col-span-2 md:flex">{label}</a>)}
        {corner && <div className="md:col-start-11 md:-ml-3">{corner}</div>}
      </div>
      <h1 style={fit} className="relative max-w-full px-5 pt-6 text-[min(21vw,calc(var(--fit)*1.42))] leading-[0.92] font-semibold tracking-[-0.045em] text-balance md:max-w-[68vw] md:px-10 md:pt-10 md:text-[min(12.5vw,var(--fit))]">{title}</h1>
      <div className={cn(GRID, "relative mt-auto items-end gap-y-6 pt-16 pb-8 text-lg leading-snug max-md:max-w-[51vw] md:pb-10")}>
        <p className="md:col-span-3">{line}</p>
        {facts.map(({ label, value }) => <p key={label} className="text-balance md:col-span-2"><b className="block font-semibold">{label}</b>{value}</p>)}
        <a href={action.href} className="inline-flex h-13 w-fit items-center self-end bg-foreground px-5 font-semibold whitespace-nowrap text-background transition-colors hover:bg-primary hover:text-primary-foreground md:col-span-3">{action.label}</a>
      </div>
    </header>
  );
}

// src/components/programme.tsx: numeral, then the entry in the column of its kind; the empty columns stay empty. status counts what is kept: 2 nights chosen
type Entry = { id: string; numeral: string; title: string; text: string; kind: string };
const COLUMNS = ["md:col-start-4", "md:col-start-7", "md:col-start-10"];
export function Programme({ title, status, entries, kept, onKeep }: { title: string; status: string; entries: Entry[]; kept: string[]; onKeep: (id: string) => void }) {
  const kinds = [...new Set(entries.map(({ kind }) => kind))].slice(0, 3), [only, setOnly] = useState<string>();
  return (
    <section className="pt-20 pb-24 md:pt-32">
      <h2 className="px-5 text-[clamp(44px,6.4vw,104px)] leading-[0.9] font-semibold tracking-[-0.05em] md:px-10">{title}</h2>
      <div role="group" aria-label={title} className={cn(GRID, "mt-12 grid-cols-3")}>
        <p aria-live="polite" className="col-span-3 flex items-center text-lg md:min-h-13">{status}</p>
        {kinds.map((kind, index) => <button key={kind} aria-pressed={only === kind} onClick={() => setOnly(only === kind ? undefined : kind)} className={cn("min-h-13 text-left text-lg font-semibold underline-offset-8 hover:underline aria-pressed:text-primary aria-pressed:underline aria-pressed:decoration-4 md:col-span-3", COLUMNS[index])}>{kind}</button>)}
      </div>
      <ol>{entries.filter(({ kind }) => !only || kind === only).map(({ id, numeral, title: name, text, kind }) => {
        return (
          <li key={id} className="px-5 md:px-10"><button aria-pressed={kept.includes(id)} onClick={() => onKeep(id)} className="group grid w-full grid-cols-[104px_1fr] items-start gap-x-6 border-t border-foreground pt-3 pb-9 text-left md:grid-cols-12 md:pb-12">
            <span className="flex flex-col items-start gap-3 font-display text-[34px] leading-none font-semibold tracking-[-0.04em] tabular-nums group-hover:text-primary md:col-span-3 md:flex-row md:items-center md:text-[44px]">{numeral}<i aria-hidden className="size-5 shrink-0 rounded-full border-2 border-current group-aria-pressed:border-primary group-aria-pressed:bg-primary md:size-6" /></span>
            <span className={cn("text-lg leading-snug md:col-span-3", COLUMNS[Math.max(0, kinds.indexOf(kind))])}><b className="mb-1.5 block text-2xl leading-[1.05] font-semibold tracking-[-0.025em] text-balance md:text-[28px]">{name}</b>{text}<span className="block text-muted-foreground md:sr-only">{kind}</span></span>
          </button></li>
        );
      })}</ol>
    </section>
  );
}

// src/components/figure.tsx: one numeral of the subject, cut by the lower edge of its field
export function Figure({ value, title, children }: { value: string; title: string; children: ReactNode }) {
  return (
    <section className="overflow-hidden bg-field-1 pt-10 text-field-foreground">
      <div className={cn(GRID, "gap-y-4 text-lg leading-snug")}><h2 className="text-2xl leading-tight font-semibold tracking-[-0.02em] md:col-span-3 md:text-[28px]">{title}</h2><div className="md:col-span-4">{children}</div></div>
      <p className="-mb-[0.1em] px-4 pt-14 font-display leading-[0.8] font-semibold tracking-[-0.07em] tabular-nums md:px-8" style={{ fontSize: "min(43vw," + 136 / Math.max(3, value.length) + "vw)" }}>{value}</p>
    </section>
  );
}`,
};
