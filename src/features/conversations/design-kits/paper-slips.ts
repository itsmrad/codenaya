import type { DesignKit } from "./kit";

export const paperSlips: DesignKit = {
  look: "paper slips: a rail across the page with paper slips clipped to it, the picked one below as one enormous ticket with punched edges, huge condensed words and a coloured stub; tearing off the stub confirms, then a rubber stamp comes down on an angle; costs stand on a till receipt with dotted lines and a torn foot",
  asked: /\b(?:(?:like|looks? like|as|real|paper|old|vintage|perforated|torn) (?:an? )?(?:paper )?(?:tickets?|receipts?|coupons?|vouchers?|boarding pass(?:es)?|till roll|order slips?|luggage tags?|library cards?|stamps?)|(?:ticket|receipt|coupon|stub|docket|voucher|till roll|boarding pass)[- ](?:style|look|design|shaped?|like)|perforated|perforations?|rubber stamps?|tear[- ]?off|ticket stubs?|paper slips?)\b/gi,
  subject: /\b(?:tickets? (?:wallet|app|for (?:my|our) (?:show|gig|play|concert)s?)|(?:concert|gig|train|ferry|cinema|event|theat(?:re|er)|raffle) tickets?|boarding pass(?:es)?|coupons?|vouchers?|order (?:slips?|tickets?|pad)|kitchen (?:tickets?|orders?|display)|dockets?|luggage (?:tags?|storage)|cloak ?rooms?|left luggage|library (?:cards?|loans?)|lending library|loyalty cards?|(?:split|share) (?:the |a )?bills?|receipts? (?:app|book|wallet|splitter|maker))\b/gi,
  site: true,
  themes: [
    { light: ["#8FC8EE", "#FFFFFF", "#0F1E2B", "#33485A", "#BC1220", "#FFFFFF"], dark: ["#0B141D", "#233749", "#EEF5FA", "#A9BBC9", "#FF8F86", "#2B0405"], fields: ["#FFD23F", "#FFB3C6", "#FF8A5C"] },
    { light: ["#F8C62F", "#FFFFFF", "#1D1606", "#574615", "#9E1330", "#FFFFFF"], dark: ["#161105", "#3B3115", "#FFF6DB", "#C9BA8B", "#FFCF45", "#1D1606"], fields: ["#FF9DB0", "#9CD2F0", "#F47A48"] },
    { light: ["#F5AEC2", "#FFFFFF", "#2B0D19", "#66344A", "#96102F", "#FFFFFF"], dark: ["#1C0911", "#46202F", "#FDEBF1", "#D3AABA", "#FFA6BD", "#2B0D19"], fields: ["#FFD94F", "#C4E07E", "#FF8163"] },
  ],
  fonts: { heading: ["Sofia Sans Extra Condensed", [800, 900]], text: ["Sofia Sans", [500, 700]] },
  radius: "0.5rem",
  rules: [
    "The page stands on one strong colour. Order: a slim header, the Rail, the Ticket as wide as the page, all in the first screen; below it a Receipt at one side, plain large text at the other.",
    "The title is the one thing to know (a place, a table, a name), one to three words. Facts are values of at most 7 signs; text is 20px.",
    "Tearing off is the one main action, for what truly happens (boarded, served, handed back); it can be put back. The stamp says it in one word. Keep it in localStorage.",
    "Bars only look like a code. For a code that must be scanned take a real library.",
    "Vary: what a slip is (ticket, order, luggage tag, loan, coupon), Facts or Lines on it, the word on the stamp.",
  ],
  sample: { about: "boat tickets", topic: /\b(?:ferry|boats?|tickets?)\b/i, names: [] },
  code: `// theme file: .torn { mask: radial-gradient(circle at var(--a), transparent 22px, black 22.5px), radial-gradient(circle at var(--b), transparent 22px, black 22.5px), radial-gradient(circle at var(--h), transparent 5px, black 5.5px) 0 0 / var(--s); mask-composite: intersect; }
// theme file: .zigzag { mask: conic-gradient(from -45deg at bottom, transparent, black 1deg 89deg, transparent 90deg) 50% / 20px 100%; }
// theme file: @keyframes stamp { from { scale: 1.7; opacity: 0; } }

// src/components/bars.tsx: looks like a barcode
export function Bars({ text, className }: { text: string; className?: string }) {
  return <span aria-hidden className={cn("flex h-20", className)}>{[...(text + text + text)].map((letter, index) => <i key={index} style={{ flexGrow: ((letter.charCodeAt(0) * (index + 3)) % 4) + 1 }} className={index % 2 ? "" : "bg-current"} />)}</span>;
}

// src/components/stamp.tsx: only once it is done. Adapted from Bevel dc3ffb7 (MIT, © 2026 the Bevel authors), as is .zigzag
export function Stamp({ children }: { children: ReactNode }) {
  return <strong role="status" className="my-6 ml-auto block w-fit shrink-0 -rotate-12 rounded-lg border-8 border-double border-current px-5 pt-2 pb-1 font-display text-5xl leading-none font-black text-primary uppercase motion-safe:animate-[stamp_.2s_ease-in] md:text-8xl dark:text-field-foreground">{children}</strong>;
}

// src/components/lines.tsx: what it holds and what it costs, dots between
export function Lines({ lines, total }: { lines: { name: string; value: string }[]; total?: { name: string; value: string } }) {
  return (
    <dl className="text-xl">
      {lines.map(({ name, value }) => <div key={name} className="flex items-baseline gap-3 py-2"><dt>{name}</dt><i aria-hidden className="min-w-6 flex-1 border-b-4 border-dotted border-current" /><dd className="font-bold tabular-nums">{value}</dd></div>)}
      {total && <div className="mt-5 flex items-end justify-between gap-4 border-t-4 border-current pt-5"><dt className="font-bold">{total.name}</dt><dd className="font-display text-7xl leading-[0.8] font-black tabular-nums md:text-8xl">{total.value}</dd></div>}
    </dl>
  );
}

// src/components/facts.tsx
export function Facts({ facts }: { facts: { label: string; value: string }[] }) {
  return <dl className="flex flex-wrap gap-x-14 gap-y-6">{facts.map(({ label, value }) => <div key={label}><dt className="text-lg">{label}</dt><dd className="font-display text-5xl leading-none font-extrabold md:text-6xl">{value}</dd></div>)}</dl>;
}

// src/components/rail.tsx: all slips; on a phone the rail is pushed sideways
type Slip = { id: string; title: string; line: string; value: string };
export function Rail({ name, slips, picked, done, onPick }: { name: string; slips: Slip[]; picked: string; done: string[]; onPick: (id: string) => void }) {
  return (
    <nav aria-label={name} className="-mx-5 overflow-x-auto px-5 pt-3 md:-mx-10 md:px-10">
      <ul className="flex min-w-max gap-4 border-t-[14px] border-foreground pb-9 md:gap-6">
        {slips.map(({ id, title, line, value }) => (
          <li key={id} className="relative w-38 md:w-50">
            <i aria-hidden className="absolute -top-6 left-1/2 z-10 h-10 w-14 -translate-x-1/2 rounded-md bg-foreground" />
            <button aria-pressed={id === picked} onClick={() => onPick(id)} className="flex min-h-44 w-full origin-top flex-col rounded-b-lg bg-card p-4 pt-8 text-left aria-pressed:bg-field-1 aria-pressed:pb-9 aria-pressed:text-field-foreground motion-safe:transition-transform motion-safe:hover:rotate-2">
              <b className="font-display text-4xl leading-none font-black">{title}</b><span className="mt-2 line-clamp-2 leading-snug">{line}</span>
              <span className="mt-auto flex items-center justify-between pt-3 text-lg font-bold">{value}{done.includes(id) && <Check aria-label="Done" className="size-7" />}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// src/components/ticket.tsx: the picked slip, the stub at the right, on a phone at the foot. children: Facts or Lines
type TicketProps = { kind: string; number: string; title: string; line: string; stub: string; done: boolean; stamp: string; action: string; undo: string; onTear: () => void; children: ReactNode };
export function Ticket({ kind, number, title, line, stub, done, stamp, action, undo, onTear, children }: TicketProps) {
  return (
    <article className="grid grid-cols-1 drop-shadow-[0_2px_2px_rgb(0_0_0/0.25)] md:grid-cols-[minmax(0,1fr)_300px]">
      <div className="torn bg-card px-6 pt-7 pb-12 dark:bg-field-2 dark:text-field-foreground [--a:0_100%] [--b:100%_100%] [--h:50%_100%] [--s:18px_100%] md:px-12 md:py-10 md:[--a:100%_0] md:[--h:100%_50%] md:[--s:100%_18px]">
        <p className="flex gap-8 text-xl font-bold"><span>{kind}</span><span>{number}</span></p>
        <h1 className="mt-5 font-display text-[clamp(68px,13vw,188px)] leading-[0.9] font-black text-balance">{title}</h1>
        <p className="mt-5 mb-8 max-w-[40ch] text-xl leading-snug md:text-2xl">{line}</p>
        <div className="items-center gap-14 md:flex"><div className="min-w-0 flex-1">{children}</div>{done && <Stamp>{stamp}</Stamp>}</div>
      </div>
      <div className={cn("torn flex flex-col gap-6 bg-field-1 px-6 pt-12 pb-7 text-field-foreground [--a:0_0] [--b:100%_0] [--h:50%_0] [--s:18px_100%] md:py-10 md:pr-8 md:pl-10 md:[--b:0_100%] md:[--h:0_50%] md:[--s:100%_18px] motion-safe:transition-transform motion-safe:duration-300", done && "translate-y-4 -rotate-2 md:translate-x-5 md:translate-y-7 md:rotate-3")}>
        <b className="font-display text-7xl leading-[0.85] font-black">{stub}</b>
        <Bars text={number} className="md:h-auto md:min-h-28 md:flex-1" />
        <button onClick={onTear} className="mt-auto min-h-14 rounded-lg border-2 border-field-foreground bg-primary px-5 text-xl font-bold text-primary-foreground">{done ? undo : action}</button>
      </div>
    </article>
  );
}

// src/components/receipt.tsx
export function Receipt({ title, children }: { title: string; children: ReactNode }) {
  return <section className="drop-shadow-[0_2px_2px_rgb(0_0_0/0.25)]"><div className="zigzag bg-card px-6 pt-9 pb-14 md:px-10 dark:bg-field-3 dark:text-field-foreground"><h2 className="mb-4 font-display text-6xl leading-none font-black">{title}</h2>{children}</div></section>;
}`,
};
