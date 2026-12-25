import type { DesignKit } from "./kit";

export const priceBoard: DesignKit = {
  look: "price board: the whole page is one framed board as it hangs behind a counter, the name across its head, below it all that is offered in columns with dotted lines to the prices, no hero, no pictures",
  asked: /\b(?:(?:price|menu) ?(?:board|list|card)|chalk ?board|all prices)\b/gi,
  subject: /\b(?:bistro|pub|diner|menus?|barber(?:shop)?|hair(?:dresser| salon)|nail salon|car wash)\b/gi,
  site: "only",
  themes: [
    { light: ["#F4EDE0", "#FFFBF2", "#231A12", "#61513F", "#8A2B1C", "#FFF6E9"], dark: ["#1B1613", "#29211C", "#F6EBDC", "#C4B19D", "#F3A27C", "#2A120A"], fields: ["#F0C35B", "#E9A58C", "#C9D3A2"] },
    { light: ["#FBF1E9", "#FFFFFF", "#2A1714", "#6B4D47", "#A33A22", "#FFFFFF"], dark: ["#1F1412", "#2F201D", "#FBE9E2", "#CDAFA6", "#FFA98A", "#2A120A"], fields: ["#F7B99B", "#F2D07A", "#D8D3B4"] },
  ],
  fonts: { heading: ["Gloock", [400]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "0.25rem",
  rules: [
    "The board fills the window; its frame and dividing lines are 2px in the text colour. The name is the h1, clamp(46px,9vw,136px) leading-[0.92]. The first prices are seen without scrolling, on a phone too.",
    "A list has 3 to 8 lines. One may stand on bg-field-1: what is only for today.",
    "Under the board: Foot, with how to get there, one action and the theme switch. No drawing, no slogan, no cards.",
    "Vary: the number of columns, where today's list stands, what a line holds (dishes, cuts, repairs, lessons, courses).",
  ],
  sample: { about: "a bistro", topic: /\b(?:cafe|café|restaurant|bistro|bar|food|menu)/i, names: ["Without meat"] },
  code: `// src/components/price-board.tsx
type Line = { name: string; note?: string; price: string; kinds?: string[] };
type List = { title: string; lines: Line[]; today?: boolean };
export function PriceBoard({ name, left, right, lists, kinds }: { name: string; left: string; right: string; lists: List[]; kinds: string[] }) {
  const [only, setOnly] = useState<string>();
  const shown = lists.map((list) => ({ ...list, lines: list.lines.filter(({ kinds: of }) => !only || of?.includes(only)) })).filter(({ lines }) => lines.length);
  return (
    <div className="m-3 border-2 border-foreground md:m-6">
      <header className="border-b-2 border-foreground px-5 pt-5 pb-7 md:px-9">
        <p className="flex flex-wrap justify-between gap-x-8 gap-y-1 text-base font-medium"><span>{left}</span><span>{right}</span></p>
        <h1 className="mt-6 text-center font-display text-[clamp(46px,9vw,136px)] leading-[0.92] tracking-[-0.03em] text-balance">{name}</h1>
      </header>
      {/* two or three kinds, such as Without meat or Under $5 */}
      <div role="group" aria-label="Show only" className="flex flex-wrap border-b-2 border-foreground">
        {kinds.map((kind) => <button key={kind} aria-pressed={only === kind} onClick={() => setOnly(only === kind ? undefined : kind)} className="min-h-12 grow border-foreground px-5 font-semibold transition-colors duration-200 not-first:border-l-2 hover:bg-secondary aria-pressed:bg-primary aria-pressed:text-primary-foreground">{kind}</button>)}
      </div>
      <div className="gap-0 md:columns-2 xl:columns-3">
        {shown.map(({ title, lines, today }) => (
          <section key={title} className={cn("break-inside-avoid px-5 py-7 md:px-9 md:py-9", today && "bg-field-1 text-field-foreground")}>
            <h2 className="mb-4 font-display text-[34px] leading-none">{title}</h2>
            <ul>{lines.map(({ name: item, note, price }) => (
              <li key={item} className="py-2.5">
                <p className="flex items-baseline gap-2.5 text-[19px] font-semibold"><span>{item}</span><span aria-hidden className="min-w-5 grow border-b-2 border-dotted border-current opacity-50" /><span className="font-display text-[22px] tabular-nums">{price}</span></p>
                {note && <p className={cn("max-w-[36ch] text-base", !today && "text-muted-foreground")}>{note}</p>}
              </li>
            ))}</ul>
          </section>
        ))}
        {!shown.length && <p className="px-5 py-12 text-xl">Nothing like that today. Ask us at the counter.</p>}
      </div>
    </div>
  );
}

// src/components/foot.tsx: address, hours and one action in one band
export function Foot({ facts, action }: { facts: { name: string; text: string }[]; action: { href: string; label: string } }) {
  return (
    <footer className="grid grid-cols-1 items-end gap-8 px-5 pt-10 pb-14 md:grid-cols-[1fr_1fr_auto] md:px-15">
      {facts.map(({ name, text }) => <p key={name} className="text-[19px]"><b className="block font-semibold">{name}</b>{text}</p>)}
      <a href={action.href} className="inline-flex min-h-14 items-center justify-center rounded-sm bg-primary px-8 text-lg font-semibold text-primary-foreground">{action.label}</a>
    </footer>
  );
}`,
};
