import type { DesignKit } from "./kit";

export const frontPage: DesignKit = {
  look: "front page: light paper, a wide serif masthead over a thick rule, one lead story with a photo, columns divided by hairlines, one red for sections",
  asked: /\b(?:editorial|newspaper|magazine(?: style)?|broadsheet|print-?like)\b/gi,
  subject: /\b(?:news|newsletters?|blogs?|articles?|stories|journalis[mt]|magazine|essays?|writers?|reading list|press|publication|recipes blog|local paper)\b/gi,
  site: true,
  themes: [
    { light: ["#FFFDF8", "#FFFFFF", "#161411", "#615B52", "#B3261E", "#FFFFFF"], fields: ["#FFD84A", "#F1E9DA"] },
    { light: ["#FFF9F0", "#FFFFFF", "#17130F", "#655B50", "#9A3412", "#FFFFFF"], fields: ["#FFC7A8", "#F0E4D2"] },
    { light: ["#FFE9DC", "#FFF6F0", "#1A1210", "#6A4F45", "#8E1B2E", "#FFFFFF"], fields: ["#FFD84A", "#F7D3C0"] },
  ],
  modes: "one",
  fonts: { heading: ["Newsreader", [400, 500, 600, 700]], text: ["Public Sans", [400, 500, 600, 700]] },
  radius: "0rem",
  rules: [
    "Page: max-w-[1320px] px-5 md:px-10. The masthead is clamp(44px,8.8vw,126px) font-semibold, centred, over a 5px rule; the date and one useful fact stand above it in 15px sans, the sections below it.",
    "Lead story two thirds wide: a true photo 500px high if there is one, else none and no block for it, headline clamp(40px,5.2vw,74px) leading-[0.98], summary 22px. Beside it three short stories. Then four columns between hairlines.",
    "All stories are in the serif (font-display), with headlines from 26px; names, times and controls in the sans. Section names in the accent, no pills, cards or shadows.",
    "Vary: one column as a large number or a quote, the lead's side, a flat yellow strip for the newsletter. Real headlines with a fact in them.",
  ],
  sample: { about: "a town's paper", topic: /\b(?:news|paper)/i, names: [] },
  code: `// src/components/masthead.tsx
export function Masthead({ name, date, fact, sections, current, onSection }: { name: string; date: string; fact: string; sections: string[]; current: string; onSection: (section: string) => void }) {
  return (
    <header>
      <p className="flex h-14 items-center justify-between gap-5 text-[15px] text-muted-foreground"><span>{date}</span><span>{fact}</span></p>
      <h1 className="border-b-[5px] border-foreground pt-3 pb-6 text-center font-display text-[clamp(44px,8.8vw,126px)] leading-none font-semibold tracking-[-0.035em] text-balance">{name}</h1>
      <nav aria-label="Sections" className="flex gap-6 overflow-x-auto border-b border-foreground py-4 font-semibold md:justify-center md:gap-9">
        {sections.map((section) => <button key={section} aria-pressed={current === section} onClick={() => onSection(section)} className="text-[17px] whitespace-nowrap text-muted-foreground hover:text-foreground aria-pressed:text-primary">{section}</button>)}
      </nav>
    </header>
  );
}

// src/components/front.tsx
type Story = { id: string; href: string; section: string; title: string; summary: string; by: string };
const Head = ({ story, className }: { story: Story; className: string }) => (
  <><p className="text-[15px] font-bold text-primary">{story.section}</p><h2 className={cn("my-2 font-display font-semibold tracking-tight text-balance", className)}><a href={story.href} className="decoration-2 underline-offset-4 hover:underline">{story.title}</a></h2></>
);
export function Front({ lead, photo, alt, side, more }: { lead: Story; photo?: string; alt?: string; side: Story[]; more: Story[] }) {
  return (
    <>
      <div className="grid gap-10 border-b border-foreground py-9 md:grid-cols-[8fr_4fr]">
        <article>
          {photo && <img src={photo} alt={alt} className="mb-6 h-72 w-full object-cover md:h-[500px]" />}
          <Head story={lead} className="text-[clamp(40px,5.2vw,74px)] leading-[0.98]" />
          <p className="max-w-[700px] font-display text-[22px] leading-[1.45] text-muted-foreground">{lead.summary}</p><p className="mt-3 text-[15px] font-medium text-muted-foreground">{lead.by}</p>
        </article>
        <div className="divide-y divide-border">
          {side.map((story) => <article key={story.id} className="py-5 first:pt-0"><Head story={story} className="text-[28px] leading-[1.1]" /><p className="text-[15px] font-medium text-muted-foreground">{story.by}</p></article>)}
        </div>
      </div>
      <div className="grid gap-8 pt-8 md:grid-cols-4 md:gap-0 md:divide-x md:divide-border">
        {more.map((story) => <article key={story.id} className="md:px-6 md:first:pl-0"><Head story={story} className="text-[26px] leading-[1.12]" /><p className="font-display text-lg text-muted-foreground">{story.summary}</p></article>)}
      </div>
    </>
  );
}

// src/components/letter.tsx: the only field of colour
export function Letter({ title, onJoin }: { title: string; onJoin: (email: string) => void }) {
  return (
    <form className="mt-14 grid items-center gap-7 bg-field-1 p-6 text-field-foreground md:grid-cols-[1fr_auto] md:p-10" onSubmit={(event) => { event.preventDefault(); onJoin(String(new FormData(event.currentTarget).get("email"))); }}>
      <h2 className="font-display text-[42px] leading-[1.05] font-semibold tracking-tight">{title}</h2>
      <div className="flex gap-2 max-md:flex-col"><input name="email" type="email" required aria-label="Your email" placeholder="Your email" className="h-14 border border-field-foreground bg-white px-4 text-[17px] placeholder:text-[#615B52] md:w-72" /><button className="h-14 bg-field-foreground px-6 text-[17px] font-semibold whitespace-nowrap text-white">Send it to me</button></div>
    </form>
  );
}`,
};
