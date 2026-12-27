import type { DesignKit } from "./kit";

export const cardDeck: DesignKit = {
  look: "deck of cards on a table: one large portrait card lies open in the middle with a framed drawing, a number and its name, the reading stands beside it, the rest of the deck is fanned out below, backs up, in an ornamental pattern",
  asked: /\b(?:tarot|oracle (?:cards?|deck)|playing[- ]cards?|(?:trading|collect(?:or|ible)|swap|flip|flash|picture|memory|fortune|mystic|reading) ?cards?|(?:deck|hand|pack|spread|stack|fan) of cards|fortune deck|card (?:deck|spread|table|reading|game)|cards (?:you|that|people|i) (?:can )?(?:flip|turn|draw|pull)|cards? (?:that|to) (?:flip|turn)|turn (?:over )?(?:a |the )?cards?|mystic(?:al)?|fortune[- ]tell(?:er|ing))\b/gi,
  subject: /\b(?:tarot|horoscopes?|card games?|(?:trading|swap|flash|playing|quiz|question|memory|conversation) ?cards?|flashcards|card collection|matching game|party game|ice ?breakers?|vocabulary)\b/gi,
  site: true,
  themes: [
    { light: ["#F6C62E", "#FFF7E0", "#23160F", "#54401B", "#9C1F1C", "#FFF7E0"], dark: ["#2B110E", "#3F1D17", "#FFE9C6", "#DDB894", "#F6C62E", "#2B110E"], fields: ["#8CCBE6", "#F58E6C", "#FFDD78", "#A5CC86"], dimFields: ["#7AACC2", "#D07C62", "#D3B25E", "#8DAE74"] },
    { light: ["#CFE0F0", "#FFFDF6", "#13233F", "#40506B", "#8A2A1B", "#FFFDF6"], dark: ["#0E1B35", "#182A4C", "#F6EBCF", "#B7C1D2", "#EBC46C", "#1A1405"], fields: ["#F4CB6B", "#8FBBE2", "#F3A58C", "#B9D3A0"], dimFields: ["#D2AE5C", "#7FA5C7", "#CF8E79", "#9BB285"] },
    { light: ["#A9CB98", "#FFFFFF", "#17241A", "#33472F", "#A81E2B", "#FFFFFF"], dark: ["#10251A", "#1C3728", "#F1F4E4", "#B4C6B2", "#FF9B8F", "#2A0A0A"], fields: ["#A6CFEC", "#F4A19B", "#F6D266", "#C3D98C"], dimFields: ["#8DB0C8", "#CE8A85", "#CFB158", "#A3B776"] },
  ],
  fonts: { heading: ["IM Fell English SC", [400]], text: ["Alegreya Sans", [500, 700, 800]] },
  radius: "1rem",
  rules: [
    "The table is the page's ground, no box round it. First screen: h1 on the left, the open card in the middle, its reading on the right, the fan cut by the lower edge.",
    "5 to 12 cards of one size and one back. A front has a frame, a number, one drawing of one thing in the arch, the name at the foot; nothing else.",
    "The reading is what this app gives: a meaning, an answer to the question on the card, the strength of a player. Two or three sentences, then one action.",
    "Headings from 30px, text 18 to 20px.",
    "Below: all cards face up in a grid, 2 across on phones, 4 above, under each one line of what it is about.",
    "Vary: the pattern and sign on the back, the arch (round, square, oval), numbers in the script that fits, what the reading holds.",
  ],
  sample: { about: "a deck for slow mornings", topic: /\b(?:cards?|deck|tarot)/i, names: [] },
  code: `// theme file: @keyframes turn { from { translate: 0 50%; scale: 0.5; rotate: y 180deg; } }

// src/components/card.tsx: both fill their box, 5 to 8
export type Card = { id: string; number: string; title: string; reading: string; drawing: ReactNode };
const FIELDS = ["bg-field-1", "bg-field-2", "bg-field-3"];
export function CardFront({ card: { number, title, drawing }, index }: { card: Card; index: number }) {
  return (
    <div className="@container size-full rounded-2xl bg-card p-[3.5%] text-foreground">
      <div className="flex h-full flex-col items-center border-2 border-foreground px-[5%] pb-[4%] text-center">
        <span className="py-[2%] font-display text-[13cqw] leading-none">{number}</span>
        <div className={cn("relative grid min-h-0 w-full flex-1 place-items-center overflow-hidden rounded-t-full border-2 border-foreground", FIELDS[index % 3])}><i className="absolute inset-x-0 bottom-0 h-1/5 border-t-2 border-field-foreground bg-field-4" />{drawing /* DRAW HERE: 100 by 100, relative, one thing that stands on the ground or hangs over it, ink lines (stroke-field-foreground, 3 wide), two flat fills */}</div>
        <span className="flex min-h-[17cqw] items-center py-1 font-display text-[9.5cqw] leading-none">{title}</span>
      </div>
    </div>
  );
}
export function CardBack() {
  return (
    <div className="size-full rounded-2xl bg-card p-[4.5%]">
      <svg viewBox="0 0 100 164" aria-hidden className="size-full stroke-primary-foreground" fill="none">
        <pattern id="back" width="12.5" height="20.5" patternUnits="userSpaceOnUse"><path d="M0 10L6 0l6 10-6 10zM6 6v8M3 10h6" strokeWidth="0.9" /></pattern>
        <rect width="100" height="164" className="fill-primary" stroke="none" /><rect x="6" y="6" width="88" height="152" fill="url(#back)" strokeWidth="1.6" />
        <circle cx="50" cy="82" r="27" className="fill-primary" strokeWidth="1.6" />
        {Array.from({ length: 12 }, (_, i) => <path key={i} d="M50 59l4 11h-8z" transform={"rotate(" + i * 30 + " 50 82)"} className="fill-primary-foreground" stroke="none" />)}
        <circle cx="50" cy="82" r="8" strokeWidth="2" />
      </svg>
    </div>
  );
}

// src/components/card-table.tsx: arrow keys or a swipe take the next card, a press turns it over
export function CardTable({ title, line, cards, action }: { title: string; line: string; cards: Card[]; action: (card: Card) => ReactNode }) {
  const [order, setOrder] = useState<string[]>([]), [at, setAt] = useState(0), [open, setOpen] = useState(true), [dealt, setDealt] = useState(false);
  const from = useRef(0), swiped = useRef(false);
  const deck = [...cards].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)), card = deck[at];
  const take = (index: number) => { setAt((index + deck.length) % deck.length); setOpen(true); };
  const shuffle = () => { setDealt(false); setOpen(false); setTimeout(() => { setOrder(cards.map(({ id }) => id).sort(() => Math.random() - 0.5)); setAt(0); setDealt(true); }, 400); };
  useEffect(() => setDealt(true), []);
  useEffect(() => {
    const onKey = ({ key, target }: KeyboardEvent) => { if ((target as HTMLElement).closest("input, textarea")) return; if (key === "ArrowLeft") take(at - 1); if (key === "ArrowRight") take(at + 1); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const round = "grid size-12 place-items-center rounded-full border-2 border-foreground hover:bg-card";
  return (
    <section className="mx-auto grid max-w-[1360px] grid-cols-1 gap-x-12 overflow-clip px-5 md:grid-cols-[1fr_auto_1fr] md:px-11">
      <div className="max-md:text-center md:pt-10">
        <h1 className="font-display text-[clamp(42px,4.7vw,72px)] leading-[0.95] text-balance">{title}</h1>
        <p className="mt-4 text-xl font-medium text-balance">{line}</p>
        <div className="mt-6 flex items-center gap-3 max-md:justify-center">
          <button onClick={shuffle} className="flex h-12 items-center gap-2.5 rounded-full bg-primary px-6 text-lg font-bold text-primary-foreground"><Shuffle className="size-5" />Shuffle</button>
          <button aria-label="Card before" onClick={() => take(at - 1)} className={round}><ChevronLeft className="size-6" /></button><button aria-label="Next card" onClick={() => take(at + 1)} className={round}><ChevronRight className="size-6" /></button>
        </div>
      </div>
      <button aria-label={open ? card.title + ", turn it over" : "A card, face down. Turn it over"} onClick={(event) => { if (!event.detail || !swiped.current) setOpen(!open); }}
        onPointerDown={(event) => { from.current = event.clientX; swiped.current = false; }} onPointerUp={(event) => { const by = event.clientX - from.current; if (Math.abs(by) > 40) { swiped.current = true; take(at - Math.sign(by)); } }}
        className="z-10 mx-auto mt-8 aspect-[5/8] w-64 touch-pan-y rounded-2xl perspective-distant md:mt-2 md:w-80">
        <span key={card.id} className={cn("relative block size-full transform-3d motion-safe:animate-[turn_0.7s_ease-out] motion-safe:transition-transform motion-safe:duration-700", !open && "rotate-y-180")}>
          <span className="absolute inset-0 backface-hidden"><CardFront card={card} index={cards.indexOf(cards.find(({ id }) => id === card.id)!)} /></span><span className="absolute inset-0 rotate-y-180 backface-hidden"><CardBack /></span>
        </span>
      </button>
      <div className="relative -mx-5 h-52 [--arc:32deg] md:col-span-3 md:row-start-2 md:h-64 md:[--arc:50deg]">
        {deck.map(({ id }, index) => (
          <button key={id} aria-label={"Card " + (index + 1) + " of " + deck.length} aria-current={index === at} onClick={() => take(index)} style={{ rotate: dealt ? "calc(var(--arc) * " + (index / (deck.length - 1) - 0.5) + ")" : "0deg" }}
            className="absolute top-9 left-1/2 -ml-12 aspect-[5/8] w-24 origin-[50%_400%] rounded-xl hover:-translate-y-5 aria-[current=true]:not-focus-visible:opacity-0 motion-safe:transition-[rotate,translate] motion-safe:duration-500 md:top-14 md:-ml-22 md:w-44"><CardBack /></button>
        ))}
      </div>
      <div aria-live="polite" className="max-md:pt-6 max-md:pb-14 md:col-start-3 md:row-start-1 md:pt-14">
        {open ? <><h2 className="font-display text-[clamp(36px,3.8vw,56px)] leading-none">{card.title}</h2><p className="mt-4 mb-7 text-xl leading-relaxed font-medium md:text-[23px]">{card.reading}</p>{action(card)}</> : <p className="text-xl font-medium">Press the card to turn it over.</p>}
      </div>
    </section>
  );
}`,
};
