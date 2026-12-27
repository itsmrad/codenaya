import type { DesignKit } from "./kit";

export const loudPoster: DesignKit = {
  look: "loud poster: one loud flat ground, one enormous black word, thick black lines, hard offset shadows, blocks in red, pink and green",
  asked: /\b(?:(?:neo-?)?brutalis[tm]|poster|loud|punk|edgy|crazy|manga|comic(?:-| )?(?:book|style|like))\b/gi,
  subject: /\b(?:festivals?|concerts?|gigs?|bands?|dj|club nights?|party|parties|events?|line-?up|skate(?:board(?:ing)?)?|street ?wear|zine|hackathon|conference|anime|manga|comics?|k-?pop)\b/gi,
  site: true,
  themes: [
    { light: ["#FFE51F", "#FFFBEA", "#0D0D0B", "#3D3A12", "#0D0D0B", "#FFE51F"], fields: ["#FF5A3C", "#FF9ECF", "#7BE05A", "#FFFBEA"] },
    { light: ["#FF9ECF", "#FFF7FB", "#120A0E", "#4A2438", "#120A0E", "#FFE51F"], fields: ["#FFE51F", "#FF6A45", "#8FE3B0", "#FFF7FB"] },
    { light: ["#FF6A3D", "#FFF8EC", "#140B06", "#2E1509", "#140B06", "#FFE51F"], fields: ["#FFE51F", "#FFB3D1", "#9BE08A", "#FFF8EC"] },
  ],
  modes: "one",
  fonts: { heading: ["Archivo", [600, 700, 800, 900]] },
  radius: "0rem",
  rules: [
    "The h1 is one short word that fills the width, font-black, leading-[0.74], tracking-[-0.055em]. Under it one 26-46px sentence with date and place, and the buy button.",
    "Lines are 4px, always black. Shadows are 8px, hard, no blur; things move into their shadow on hover. No radius, no greys, no thin type.",
    "Blocks differ in width and colour, so the headliner is seen first. Black bands divide the page.",
    "Vary: the ground colour, the word, one rough shape (star, ticket, arrow) and the grid's widths. For a tool in this style use the lines and shadows with a 40-60px headline. For comics or anime the blocks are the panels of a page, cut at slants, with your own figures and none from a series.",
  ],
  sample: { about: "a music weekend", topic: /\b(?:music|festival|concert|band|line-?up)/i, names: ["Who plays when", "On my list"] },
  code: `// src/components/poster-hero.tsx
export const PRESS = "border-4 border-foreground shadow-[8px_8px_0_var(--foreground)] transition duration-100 hover:translate-1 hover:shadow-[4px_4px_0_var(--foreground)] active:translate-2 active:shadow-none";
export function PosterHero({ word, line, action, links, date }: { word: string; line: string; action: string; links: { href: string; label: string }[]; date: string }) {
  return (
    <>
      <header className="flex items-stretch border-b-4 border-foreground bg-card font-bold">
        <a href="#top" className="border-r-4 border-foreground px-6 py-4 text-[22px] font-black">{word}</a>
        {links.map(({ href, label }) => <a key={href} href={href} className="flex items-center border-r-4 border-foreground px-6 hover:bg-field-2 max-md:hidden">{label}</a>)}
        <span className="ml-auto flex items-center bg-foreground px-5 whitespace-nowrap text-background">{date}</span>
      </header>
      <section id="top" className="overflow-hidden px-4 pt-9 pb-14 md:px-10">
        <h1 className="-ml-[0.03em] leading-[0.74] font-black tracking-[-0.055em]" style={{ fontSize: "min(392px," + 128 / Math.max(word.length, 5) + "vw)" }}>{word}</h1>
        <div className="mt-11 grid items-end gap-8 md:grid-cols-[1fr_auto]">
          <p className="max-w-3xl text-[clamp(26px,3.2vw,46px)] leading-[1.02] font-extrabold tracking-tight text-balance">{line}</p>
          <a href="#tickets" className={cn("bg-field-1 px-9 py-6 text-center text-2xl font-black whitespace-nowrap text-field-foreground", PRESS)}>{action}</a>
        </div>
      </section>
    </>
  );
}

// src/components/line-up.tsx: widths change from block to block, the first is the headliner
type Act = { id: string; name: string; stage: string; time: string };
const FIELDS = ["bg-field-1", "bg-field-2", "bg-field-3", "bg-background", "bg-field-4"], SPANS = ["md:col-span-8", "md:col-span-4", "md:col-span-4", "md:col-span-3", "md:col-span-5"];
export function LineUp({ days }: { days: { name: string; acts: Act[] }[] }) {
  const [day, setDay] = useState(0), [mine, setMine] = useState<string[]>([]);
  return (
    <section className="border-t-4 border-foreground bg-card px-4 py-16 md:px-10">
      <h2 className="mb-7 text-[clamp(46px,6.5vw,96px)] leading-[0.88] font-black tracking-[-0.05em]">Who plays when</h2>
      <div className="mb-8 flex w-fit max-w-full border-4 border-foreground">
        {days.map(({ name }, index) => <button key={name} aria-pressed={day === index} onClick={() => setDay(index)} className="border-foreground px-4 py-3.5 text-lg font-extrabold not-first:border-l-4 aria-pressed:bg-foreground aria-pressed:text-background md:px-8 md:text-[22px]">{name}</button>)}
      </div>
      <div className="grid gap-5 md:grid-cols-12">
        {days[day]?.acts.map(({ id, name, stage, time }, index) => {
          const on = mine.includes(id);
          return (
            <button key={id} aria-pressed={on} onClick={() => setMine(on ? mine.filter((other) => other !== id) : [...mine, id])}
              className={cn("flex min-h-44 flex-col justify-between p-5 text-left text-field-foreground md:min-h-58", PRESS, FIELDS[index % FIELDS.length], SPANS[index % SPANS.length])}>
              <span className="flex justify-between gap-3 text-lg font-bold"><span>{time}, {stage}</span><span>{on ? "On my list" : "Add"}</span></span>
              <strong className={cn(index === 0 ? "text-[clamp(48px,7vw,104px)]" : "text-[clamp(32px,3.4vw,50px)]", "leading-[0.9] font-black tracking-tight")}>{name}</strong>
            </button>
          );
        })}
      </div>
    </section>
  );
}`,
};
