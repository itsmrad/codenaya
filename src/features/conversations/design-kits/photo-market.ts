import type { DesignKit } from "./kit";

export const photoMarket: DesignKit = {
  look: "photo market: one warm coloured wall, large photos in window frames of different shapes, the search is a sentence, plain text under each photo",
  asked: /\b(?:photo-?(?:led|heavy|based)|big photos|large photos)\b/gi,
  subject: /\b(?:rentals?|rent|stays?|homes?|houses?|apartments?|rooms?|real estate|propert(?:y|ies)|listings?|marketplace|second-?hand|vintage|classifieds|gallery|photograph(?:y|ers?)|venues?|hosts?|guests?|places?)\b/gi,
  site: true,
  themes: [
    { light: ["#F3C64B", "#FFF8E4", "#22170B", "#594316", "#B8290F", "#FFFFFF"], dark: ["#1D1411", "#2C1F19", "#FFF1D6", "#CDB393", "#FFC94A", "#22170B"], fields: ["#FFC94A", "#FF9F7A", "#A9CDA0"] },
    { light: ["#F2B8A0", "#FFF6EF", "#2A120A", "#5E3322", "#8C1D18", "#FFFFFF"], dark: ["#20110C", "#331E17", "#FFEDE3", "#D3B0A0", "#FFAF8F", "#2A120A"], fields: ["#FFC94A", "#FFAF8F", "#D9E0A8"] },
    { light: ["#EFE9DC", "#FFFFFF", "#1E1A14", "#5C5446", "#A63D12", "#FFFFFF"], dark: ["#161310", "#25201B", "#F7F0E2", "#B8AD9A", "#FF9A6B", "#1E0E05"], fields: ["#FFC94A", "#FF9F7A", "#A9CDA0"] },
  ],
  fonts: { heading: ["Fraunces", [400, 500, 600]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "0.75rem",
  rules: [
    "Page: top bar, max-w-[1360px] px-5 md:px-11. The h1 is the search itself, clamp(40px,6.1vw,86px) font-medium leading-[1.06] tracking-[-0.035em]; the underlined words in the accent are selects.",
    "Photos: 12-column grid, items-end, gap-x-7 gap-y-11, 320-400px high, spans 5 3 4 7 5 so no row repeats. Frames in bg-card, 12px wide. Real photos only, with a true alt text.",
    "Text sits under the photo on the ground: name in serif 25px, place left, price right in bold. No box, badge, star or shadow. Add a map or a filter row only when there are more than about twelve items.",
    "Vary: the ground colour, the frame (window, polaroid, shelf, shop front, plain rounded 20px) and the sentence. For a buy-and-sell app use a square grid and a category row with own drawings.",
  ],
  sample: { about: "places to stay", topic: /\b(?:stay|home|house|rent|holiday|travel)/i, names: ["I want to wake up to", "any view"] },
  code: `// src/components/sentence-search.tsx: the headline is the filter
export function SentenceSearch({ view, nights, onView, onNights, count }: { view: string; nights: number; onView: (view: string) => void; onNights: (nights: number) => void; count: number }) {
  const word = "max-w-full cursor-pointer appearance-none border-b-[0.05em] border-primary bg-transparent pb-[0.08em] leading-tight text-primary [field-sizing:content]";
  return (
    <div className="mt-14 mb-11">
      <h1 className="max-w-6xl font-display text-[clamp(40px,6.1vw,86px)] leading-[1.06] font-medium tracking-[-0.035em]">
        I want to wake up to{" "}
        <select aria-label="The view" value={view} onChange={(event) => onView(event.target.value)} className={word}>
          <option value="">any view</option><option value="water">water</option><option value="trees">trees</option>
        </select>{" "}
        and stay for{" "}
        <select aria-label="How long" value={nights} onChange={(event) => onNights(Number(event.target.value))} className={word}>
          <option value={2}>a weekend</option><option value={7}>a week</option>
        </select>
      </h1>
      <p aria-live="polite" className="mt-5 text-[19px] font-medium text-muted-foreground">{count} homes. Prices are for {nights} nights.</p>
    </div>
  );
}

// src/components/window-grid.tsx: frame shapes and widths change from photo to photo
type Home = { id: string; name: string; place: string; photo: string; alt: string; price: number };
const SPANS = ["md:col-span-5", "md:col-span-3", "md:col-span-4", "md:col-span-7", "md:col-span-5"];
const SHAPES = ["rounded-none", "rounded-t-full", "rounded-full", "rounded-none", "rounded-t-full"];
export function WindowGrid({ homes, kept, onKeep }: { homes: Home[]; kept: string[]; onKeep: (id: string) => void }) {
  if (!homes.length) return <p className="py-16 text-xl">Nothing with that view yet. Try another one.</p>;
  return (
    <div className="grid grid-cols-1 items-end gap-x-7 gap-y-11 md:grid-cols-12">
      {homes.map(({ id, name, place, photo, alt, price }, index) => {
        const shape = SHAPES[index % SHAPES.length], round = shape === "rounded-full", isKept = kept.includes(id);
        return (
          <article key={id} className={cn("group relative min-w-0", SPANS[index % SPANS.length])}>
            <div className={cn("relative overflow-hidden bg-card p-3 transition duration-300 group-hover:-translate-y-1.5", shape)}>
              <img src={photo} alt={alt} loading={index < 3 ? "eager" : "lazy"} className={cn("w-full object-cover", shape, round ? "aspect-square" : "h-80 md:h-[400px]")} />
              {shape === "rounded-none" && <><span aria-hidden className="absolute inset-y-0 left-1/2 w-2.5 -translate-x-1/2 bg-card" /><span aria-hidden className="absolute inset-x-0 top-[38%] h-2.5 bg-card" /></>}
              <button aria-pressed={isKept} aria-label={(isKept ? "Remove " : "Keep ") + name} onClick={() => onKeep(id)}
                className={cn("absolute bottom-7 h-11 rounded-full px-5 text-[15px] font-semibold", round ? "left-1/2 -translate-x-1/2" : "right-7", isKept ? "bg-primary text-primary-foreground" : "bg-card text-card-foreground")}>{isKept ? "Kept" : "Keep"}</button>
            </div>
            {!round && <div aria-hidden className="-mx-2.5 h-4 rounded-b-md bg-card" />}
            <h2 className="mt-4 font-display text-[25px] leading-tight font-semibold tracking-tight">{name}</h2>
            <p className="mt-1 flex justify-between gap-3 font-medium text-muted-foreground"><span>{place}</span><b className="text-foreground tabular-nums">{"$" + price}</b></p>
          </article>
        );
      })}
    </div>
  );
}`,
};
