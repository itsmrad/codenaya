import type { DesignKit } from "./kit";

export const playbill: DesignKit = {
  look: "playbill: a letterpress bill on coloured paper, every line set to the full width in another wooden letter, stars, heavy rules, pointing hands, a woodcut; below it boxed old advertisements and a coupon",
  asked: /\b(?:letter ?press|wood ?type|wood ?cuts?|lino ?cuts?|broad ?sides?|play ?bills?|hand ?bills?|(?:show|theatre|theater|fight|boxing) ?(?:bill|poster)s?|(?:old|vintage|antique|victorian|1[89]th century|19(?:0|1)0s) (?:show |theatre |circus |newspaper )?(?:ads?|adverts?|advertis(?:ing|ements?)|posters?|prints?|bills?|labels?|handbills?)|victoriana?|wild west|western|cowboys?|saloon|wanted poster|circus|fair ?ground|match ?box(?:es)?(?: labels?)?|apothecary|snake oil)\b/gi,
  subject: /\b(?:circus|rodeos?|saloons?|barbecue|bbq|smoke ?house|magicians?|magic shows?|variety shows?|vaudeville|music hall|puppet shows?|fun ?fairs?|fair ?grounds?|county fairs?|letterpress (?:shop|studio|printers?)|print shop|distiller(?:y|ies)|cordials?|tonics?|bitters|barber ?shop|moustache|ghost (?:walks?|tours?)|steam (?:fair|railway)|country music)\b/gi,
  site: "only",
  themes: [
    { light: ["#EFCB62", "#F8E3A2", "#1D160C", "#57451C", "#9A1B1E", "#FFF3CF"], fields: ["#EE7E63", "#A9CBB7", "#F8E3A2"] },
    { light: ["#F1B7AC", "#FADDD6", "#1C1214", "#5E3639", "#1C1214", "#FADDD6"], fields: ["#F3CE6A", "#C9D9D6", "#FADDD6"] },
    { light: ["#BFD0C0", "#E2EADF", "#14190F", "#3C4A39", "#8B1D18", "#FFF6E6"], fields: ["#F0BE4C", "#EE8A6C", "#E2EADF"] },
  ],
  modes: "one",
  fonts: { heading: ["Holtwood One SC", [400]], text: ["Besley", [400, 500, 600, 700, 800, 900]] },
  radius: "0rem",
  rules: [
    "The bill: 5 to 8 lines, each a FitLine, no two alike beside each other. The name is the h1, in 2 lines of 6 to 13 letters, 3 at most (join short words), so that the woodcut shows on the first screen.",
    "Two inks on coloured paper: text colour and primary. Fields only in single notices.",
    "The words are the old kind: plain claims, prices, places, the hour. No invented awards.",
    "A notice has one claim, one or two sentences in 18px or more, one price or hour.",
    "Vary: the woodcut, the order of the faces, how tall they stand, the notices' widths, the ornament.",
  ],
  sample: { about: "a travelling show", topic: /\b(?:circus|show|theat)/i, names: [] },
  code: `// src/components/fit-line.tsx: one line, its ink exactly as wide as the column. tall: 1 to 2.4, stretches capitals like wood type
const FACES = {
  wood: "font-display uppercase",
  shaded: "font-display text-primary uppercase [text-shadow:.045em_.045em_0_var(--foreground)]",
  slab: "font-sans font-black uppercase",
  italic: "font-sans font-semibold italic [font-synthesis:style]",
};
export type Line = { text: string; face: keyof typeof FACES; tall?: number };
export function FitLine({ text, face, tall = 1 }: Line) {
  const type = useRef<HTMLSpanElement>(null);
  const [style, setStyle] = useState<React.CSSProperties>({ fontSize: 100 / text.length + "cqw" }); // until measured
  useEffect(() => {
    const span = type.current!, box = span.parentElement!, pen = document.createElement("canvas").getContext("2d")!;
    const fit = () => {
      const css = getComputedStyle(span);
      pen.font = [css.fontStyle, css.fontWeight, "100px", css.fontFamily].join(" ");
      const ink = pen.measureText(css.textTransform === "uppercase" ? text.toUpperCase() : text);
      const up = ink.actualBoundingBoxAscent / 100, down = ink.actualBoundingBoxDescent / 100, left = ink.actualBoundingBoxLeft / 100;
      const base = 0.5 + (ink.fontBoundingBoxAscent - ink.fontBoundingBoxDescent) / 200, size = box.clientWidth / (left + ink.actualBoundingBoxRight / 100);
      const margin = [up - base, 0, down + base - 1 + (tall - 1) * (up + down), left].map((side) => side + "em").join(" ");
      setStyle(size < 15 ? { fontSize: 18, lineHeight: 1.25, whiteSpace: "normal", width: "auto" } /* too long for a phone */ : { fontSize: size, margin, transform: "scaleY(" + tall + ")", transformOrigin: "0 " + (base - up) + "em" });
    };
    const watch = new ResizeObserver(fit);
    document.fonts.ready.then(() => watch.observe(box));
    return () => watch.disconnect();
  }, [text, face, tall]);
  return <span className="@container flow-root text-center text-balance"><span ref={type} style={style} className={cn("block w-max leading-none whitespace-nowrap [text-rendering:geometricPrecision]", FACES[face])}>{text}</span></span>;
}

// src/components/ornaments.tsx
const star = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 4.4 : 11, a = (i * Math.PI) / 5; return 12 + r * Math.sin(a) + "," + (12 - r * Math.cos(a)); }).join(" ");
export const Star = ({ className }: { className?: string }) => <svg viewBox="0 0 24 24" aria-hidden className={cn("size-6 shrink-0 fill-current", className)}><polygon points={star} /></svg>;
export const Stars = () => <div aria-hidden className="flex items-center gap-3"><i className="h-2 grow border-y-2 border-foreground" /><Star /><Star className="size-9" /><Star /><i className="h-2 grow border-y-2 border-foreground" /></div>;
export const Rule = () => <div aria-hidden className="h-3 border-t-8 border-b-2 border-foreground" />;
export const Hand = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 120 56" aria-hidden className={cn("h-10 w-20 shrink-0 fill-current", className)}>
    <rect y="8" width="20" height="46" /><rect x="24" y="10" width="42" height="42" rx="12" /><rect x="44" y="10" width="74" height="13" rx="6.5" />
    {[25, 35, 45].map((y) => <rect key={y} x="54" y={y} width={28 - (y - 25) / 4} height="8.5" rx="4.2" />)}
    <rect x="34" y="0" width="34" height="11" rx="5.5" transform="rotate(-8 34 0)" />
  </svg>
);

// src/components/bill.tsx: lines are the h1; left and right the facts beside the woodcut
type Fact = { label: string; value: string };
export function Bill({ over, lines, under, cut, left, right, action, href }: { over: Line; lines: Line[]; under: Line[]; cut: ReactNode; left: Fact[]; right: Fact[]; action: string; href: string }) {
  const column = (facts: Fact[]) => <dl className="grid grid-cols-2 gap-4 text-center max-md:[&>:last-child:nth-child(odd)]:col-span-2 md:grid-cols-1">{facts.map(({ label, value }) => <div key={label} className="grid content-center border-2 border-foreground px-2 py-4"><dt className="text-base font-semibold italic">{label}</dt><dd className="mt-1 text-[clamp(20px,2vw,28px)] leading-tight font-extrabold text-balance">{value}</dd></div>)}</dl>;
  return (
    <section className="mx-auto max-w-[1120px] p-3 md:p-6">
      <div className="border-[6px] border-double border-foreground bg-background p-4 md:border-8 md:px-10 md:py-8">
        <div className="flex flex-col gap-4 md:gap-5">
          <FitLine {...over} />
          <h1 className="flex flex-col gap-4 md:gap-6">{lines.map((line) => <FitLine key={line.text} {...line} />)}</h1>
          <Stars />
          <div className="grid grid-cols-1 gap-5 md:grid-cols-[1fr_1.7fr_1fr]">{column(left)}<div className="max-md:order-first">{cut /* DRAW HERE: a woodcut of the thing itself: one solid fill-foreground shape, light cut out as rows of short pointed fill-background strokes, one part in fill-primary, rays around it */}</div>{column(right)}</div>
          <Rule />
          {under.map((line) => <FitLine key={line.text} {...line} />)}
          <a href={href} className="flex min-h-16 items-center justify-center gap-5 bg-primary px-4 py-3 text-center text-[clamp(20px,2.6vw,34px)] text-balance leading-tight font-extrabold text-primary-foreground hover:underline"><Hand className="max-md:hidden" />{action}<Hand className="-scale-x-100 max-md:hidden" /></a>
        </div>
      </div>
    </section>
  );
}

// src/components/notices.tsx: any number of boxes fills the rows
type Notice = { title: Line; text: string; price?: string; picture?: ReactNode };
const WIDTHS = ["lg:basis-[44%]", "lg:basis-[24%]", "lg:basis-[24%]", "lg:basis-[28%]", "lg:basis-[22%]", "lg:basis-[40%]"];
const TONES = ["", "bg-field-1 text-field-foreground", "", "bg-field-2 text-field-foreground", "bg-foreground text-background", ""];
export function Notices({ notices, children }: { notices: Notice[]; children?: ReactNode }) {
  return (
    <section className="mx-auto flex max-w-[1120px] flex-wrap px-3 pt-0.5 pl-3.5 md:px-6">
      {notices.map(({ title, text, price, picture }, index) => (
        <article key={title.text} className={cn("@container -mt-0.5 -ml-0.5 flex grow basis-full flex-col gap-4 border-2 border-foreground bg-background p-5 md:p-7", WIDTHS[index % 6], TONES[index % 6])}>
          {picture}
          <h2><FitLine {...title} /></h2>
          <p className="grow text-lg leading-snug font-medium text-pretty @sm:text-2xl">{text}</p>
          {price && <p className="flex items-center gap-3 border-t-2 border-current pt-3 text-xl font-black"><Hand className="h-6 w-12" />{price}</p>}
        </article>
      ))}
      {children}
    </section>
  );
}

// src/components/coupon.tsx: last child of Notices; becomes the ticket. unit "Seats", stub "Admit"
type Order = { day: string; seats: string; name: string };
export function Coupon({ title, unit, stub, days, action, onOrder }: { title: Line; unit: string; stub: string; days: string[]; action: string; onOrder: (order: Order) => void }) {
  const [ticket, setTicket] = useState<Order>();
  const field = "h-13 w-full border-2 border-input bg-card px-3 text-lg text-card-foreground";
  const box = "mt-6 -ml-0.5 grow basis-full border-2 border-dashed border-foreground bg-background p-5 md:p-9";
  if (ticket) return <div role="status" className={box}><div className="mx-auto grid max-w-2xl grid-cols-1 gap-5"><FitLine text={stub + " " + ticket.seats} face="shaded" tall={1.4} /><FitLine text={ticket.name + ", " + ticket.day} face="italic" /></div></div>;
  return (
    <form className={box} onSubmit={(event) => { event.preventDefault(); const order = Object.fromEntries(new FormData(event.currentTarget)) as Order; setTicket(order); onOrder(order); }}>
      <h2 className="mb-7"><FitLine {...title} /></h2>
      <div className="grid grid-cols-1 items-end gap-5 text-lg font-semibold md:grid-cols-[1fr_140px_1.4fr_auto]">
        <label>Day<select name="day" className={field}>{days.map((day) => <option key={day}>{day}</option>)}</select></label>
        <label>{unit}<input name="seats" type="number" min={1} max={9} defaultValue={2} required className={field} /></label>
        <label>Name<input name="name" required pattern=".*[^ ].*" autoComplete="name" className={field} /></label>
        <button className="h-13 bg-primary px-7 text-lg font-extrabold text-primary-foreground">{action}</button>
      </div>
    </form>
  );
}`,
};
