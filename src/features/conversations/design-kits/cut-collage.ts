import type { DesignKit } from "./kit";

export const cutCollage: DesignKit = {
  look: "cut collage: one huge thing cut from flat paper over a sheet and a wavy leaf, the headline on pieces of paper half over it, torn bands of colour across the page",
  asked: /\b(?:(?:photo|paper|digital )?-?collages?|scrap ?book(?:ing)?|photo ?montage|cut[- ]?outs?|cut[- ]?(?:up )?paper|paper[- ]?(?:cuts?|cut-?outs?|craft|scraps?|shapes?|layers?)|(?:torn|ripped)[- ](?:paper|posters?|edges?|pieces)|torn|mixed[- ]media|dada(?:is[mt])?|matisse|(?:like |an? )?art journal|scissors?|ransom note|pop[- ]?up book|mood ?board)\b/gi,
  subject: /\b(?:collages?|mood ?boards?|puppet(?:s|ry)?|puppet theat(?:re|er)|poetry|poets?|poems?|spoken word|art (?:journal|class(?:es)?|club|workshops?)|craft (?:club|workshops?)|paper (?:craft|theat(?:re|er))|illustrators?|print ?makers?|children'?s (?:theat(?:re|er)|museum)|circus|street theat(?:re|er))\b/gi,
  site: true,
  themes: [
    { light: ["#F7C531", "#FFFBF2", "#17181C", "#4A3E1B", "#A3132B", "#FFF6E8"], dark: ["#14161B", "#2D323D", "#F6EFE2", "#B9B4A9", "#F7C531", "#1A1604"], fields: ["#F2654B", "#8DB7F0", "#FFA9BC", "#8CC98A"] },
    { light: ["#A9C8EE", "#FAFBFC", "#141A2B", "#38445E", "#B01537", "#FFFFFF"], dark: ["#101626", "#26314A", "#EDF1F7", "#ABB6CA", "#FF9F8C", "#25100B"], fields: ["#F6C22F", "#F2705A", "#F9B7C6", "#7FC293"] },
    { light: ["#F6AFBD", "#FFF9F8", "#231218", "#5E333F", "#8E1230", "#FFF3F0"], dark: ["#1B1115", "#38252C", "#FAEBEC", "#CFB1B7", "#FFD04A", "#221802"], fields: ["#6FA6EA", "#F9CB3E", "#F0644C", "#86C79A"] },
  ],
  fonts: { heading: ["Londrina Solid", [400, 900]], text: ["Work Sans", [500, 600, 700]] },
  radius: "0.375rem",
  rules: [
    "The headline is 2 or 3 pieces of 1 to 3 words over the subject's edge, never its face.",
    "Then Bands, another colour and seed each, bare ground between two; Strips lie on the ground or bg-field-4. A Band with turn={-1.5} under the first screen says one fact in big letters.",
    "Paper lies over paper, text never over text. Neighbours never share a colour. No frames, no equal cards.",
    "Drawings are flat shapes without outlines; a photo is cut with CUTS.",
    "An app has no Collage or Bands: a headline in two Pieces beside a drawing, then Strips next to Sheet, crossOut for done.",
    "Vary: the subject, the leaf's lobes, what a strip is (a task, a poem).",
  ],
  sample: { about: "a small theatre's evenings", topic: /\b(?:theatre|theater|stage|puppets?)\b/i, names: [] },
  code: `// src/components/paper.tsx: every shape is cut here
// theme file: @utility shadow-cut { filter: drop-shadow(0 2px 1px rgb(0 0 0 / .22)) drop-shadow(0 10px 14px rgb(0 0 0 / .2)); }
export const CUTS = ["polygon(1% 4%,46% 0,99% 3%,97% 52%,100% 97%,51% 100%,2% 96%,0 45%)", "polygon(0 0,58% 3%,100% 1%,98% 97%,40% 100%,3% 98%)"];
const STEPS = [...Array(101).keys()];
// Torn above and below.
export const tear = (seed: number) => {
  const deep = (step: number) => (7 + 3 * Math.sin(step * 0.23 + seed) + 4 * ((Math.sin(step * 91.7 + seed) * 4373) % 1)).toFixed(1) + "px";
  return "polygon(" + [...STEPS.map((step) => step + "% " + deep(step)), ...STEPS.map((step) => 100 - step + "% calc(100% - " + deep(step + 200) + ")")] + ")";
};
// 5 to 11 lobes
export const leaf = (lobes: number) => "polygon(" + STEPS.map((step) => {
  const turn = (step / 50) * Math.PI, far = 37 + 13 * Math.cos(lobes * turn + Math.sin(turn));
  return (50 + far * Math.cos(turn)).toFixed(1) + "% " + (50 + far * Math.sin(turn)).toFixed(1) + "%";
}) + ")";
export const PAPERS = ["bg-card text-card-foreground", "bg-field-2 text-field-foreground", "bg-foreground text-background", "bg-field-3 text-field-foreground", "bg-field-1 text-field-foreground"];
export const Cut = ({ shape, paper, turn = 0, place, children }: { shape: string; paper: string; turn?: number; place?: string; children?: ReactNode }) => <div className={cn("shadow-cut", place)} style={{ rotate: turn + "deg" }}><div className={cn("size-full", paper)} style={{ clipPath: shape }}>{children}</div></div>;
export const Piece = ({ look = 0, turn, children }: { look?: number; turn?: number; children: ReactNode }) => <Cut shape={CUTS[look % 2]} paper={cn("px-6 pt-4 pb-6", PAPERS[look % 5])} turn={turn} place="w-fit max-w-full">{children}</Cut>;
export const Torn = ({ seed, paper, children }: { seed: number; paper: string; children: ReactNode }) => <span className="block bg-card py-1.5 dark:bg-foreground/90" style={{ clipPath: tear(seed) }}><span className={cn("block", paper)} style={{ clipPath: tear(seed + 3) }}>{children}</span></span>;
export const Pin = () => <i aria-hidden className="absolute -top-1 left-1/2 z-10 size-5 rounded-full border-4 border-primary bg-primary-foreground shadow-cut" />;

// src/components/collage.tsx: notes are two short captions
export function Collage({ pieces, line, href, action, notes, children }: { pieces: string[]; line: string; href: string; action: string; notes: string[]; children: ReactNode }) {
  return (
    <section className="relative mx-auto grid max-w-[1440px] grid-cols-1 px-4 pt-4 pb-14 md:px-10 lg:min-h-[800px] lg:grid-cols-12 lg:content-between">
      <h1 className="contents font-display text-[clamp(56px,8.4vw,132px)] leading-[0.86] font-black">
        {pieces.map((piece, index) => <span key={piece} style={{ gridRow: index && index === pieces.length - 1 ? 3 : index + 1 }} className={cn("z-10 lg:col-[1/13]", index % 2 ? "-mt-3 justify-self-end lg:mt-0" : "justify-self-start")}><Piece look={index} turn={[-3, 2, -1.5][index]}>{piece} </Piece></span>)}
      </h1>
      <div className="relative row-4 mx-3 -mt-8 aspect-square lg:col-[3/11] lg:row-[1/5] lg:m-0 lg:aspect-auto">
        <Cut shape={CUTS[0]} paper="bg-field-1" turn={3} place="absolute inset-[4%_8%_10%_4%]" />
        <Cut shape={leaf(7)} paper="bg-field-4" turn={-12} place="absolute inset-[0%_-4%_20%_38%]" />
        {/* DRAW HERE: the subject in 6 to 12 flat shapes, in fill-foreground, fill-card, fill-field-2, fill-field-3, fill-primary; it fills the box */}
        <div className="absolute inset-0 shadow-cut [&_svg]:overflow-visible">{children}</div>
      </div>
      <div className="z-10 row-5 -mt-6 flex justify-between gap-3 text-lg leading-tight font-semibold lg:contents">
        {notes.map((note, index) => <div key={note} className={cn("relative max-w-56 lg:absolute", index ? "mt-6 lg:top-[14%] lg:right-10" : "lg:bottom-16 lg:left-[9%]")}><Pin /><Piece look={index * 3} turn={index ? 3 : -4}>{note}</Piece></div>)}
      </div>
      <Cut shape={CUTS[1]} paper="bg-card p-8" place="z-10 row-6 mt-6 max-w-lg lg:col-[8/13] lg:row-4 lg:justify-self-end">
        <p className="text-xl font-semibold">{line}</p>
        <a href={href} className="mt-5 inline-flex h-14 items-center rounded-md bg-primary px-8 text-xl font-bold text-primary-foreground">{action}</a>
      </Cut>
    </section>
  );
}

// src/components/band.tsx
export function Band({ id, seed, colour, turn = 0, children }: { id?: string; seed: number; colour: string; turn?: number; children: ReactNode }) {
  return (
    <section id={id} className={cn("relative -my-3", turn && "z-10 -mx-4 -my-9")} style={{ rotate: turn + "deg" }}>
      <Torn seed={seed} paper={cn("px-4 md:px-10", turn ? "py-7" : "py-20 md:py-24", colour)}><div className="mx-auto max-w-[1360px]">{children}</div></Torn>
    </section>
  );
}

// src/components/strips.tsx: the open one lies on the Sheet; marked: pinned or crossed out
type Scrap = { id: string; name: string; note: string; value: string; text: string; picture?: ReactNode };
export function Strips({ items, open, onOpen, marked, crossOut }: { items: Scrap[]; open: string; onOpen: (id: string) => void; marked: string[]; crossOut?: boolean }) {
  return (
    <ol>{items.map(({ id, name, note, value }, index) => (
      <li key={id} className="relative -mt-3 odd:mr-[6%] even:ml-[7%] nth-[3n]:mr-[11%]">
        <button aria-pressed={open === id} onClick={() => onOpen(id)} className="block w-full text-left text-lg shadow-cut aria-pressed:-rotate-2">
          <Torn seed={index + 11} paper={cn("flex items-center gap-4 p-6", PAPERS[(index + 1) % 5])}>
            <span className="min-w-0 flex-1 font-medium"><b className={cn("block font-display text-[clamp(30px,3.2vw,46px)] leading-none font-black", crossOut && marked.includes(id) && "line-through decoration-4")}>{name}</b>{note}</span><b>{value}</b>
          </Torn>
        </button>
        {!crossOut && marked.includes(id) && <Pin />}
      </li>
    ))}</ol>
  );
}

// src/components/sheet.tsx: children are its buttons
export function Sheet({ item, children }: { item: Scrap; children: ReactNode }) {
  return (
    <article aria-live="polite" className="relative">
      <Cut shape={CUTS[1]} paper="bg-field-1" turn={3} place="absolute inset-0" />
      <Cut shape={CUTS[0]} paper="bg-card px-6 py-10 text-card-foreground md:px-10" place="relative">
        <div className="aspect-[3/2] bg-field-3 p-6 [&_svg]:size-full" style={{ clipPath: CUTS[1] }}>{item.picture}</div>
        <h3 className="mt-7 font-display text-[clamp(38px,4.4vw,64px)] leading-none font-black">{item.name}</h3>
        <p className="mt-3 text-xl font-medium">{item.text}</p>
        <div className="mt-6 flex gap-3">{children}</div>
      </Cut>
    </article>
  );
}`,
};
