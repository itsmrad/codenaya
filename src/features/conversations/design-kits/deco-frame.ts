import type { DesignKit } from "./kit";

export const decoFrame: DesignKit = {
  look: "ornamental page: one centre axis, a stepped double-line frame around the first screen, a large fan of rays with the subject's drawing in it, wide capitals, tall doors that slide open, medallions on a line",
  asked: /\b(?:art[- ]?deco|deco|gatsby|jazz age|roaring (?:twenties|20s)|(?:19)?20s (?:style|look|glamour|party)|flapper|art[- ]?nouveau|secession|belle [eé]poque|cinema palace|ornamental|ornate)\b/gi,
  subject: /\b(?:cocktail bars?|speakeas(?:y|ies)|ballrooms?|cabarets?|opera|grand hotels?|picture house|jazz (?:clubs?|nights?|bars?)|masquerades?|galas?|burlesque|perfumer(?:y|s)?|orchestras?)\b/gi,
  site: "only",
  themes: [
    { light: ["#0F2B27", "#173A34", "#FBEFD2", "#C9D0B6", "#F2C45F", "#132420"], fields: ["#F2C45F", "#F08A6B", "#A8D2B4"] },
    { light: ["#16130E", "#241F16", "#F8ECCF", "#C8B78F", "#E8B84A", "#1B1608"], fields: ["#E8B84A", "#F3DDAA", "#E2745A"] },
    { light: ["#F7DDD6", "#FFF3EE", "#2C1220", "#6B4250", "#8A1B3C", "#FFF3EE"], fields: ["#EE8F78", "#F4C357", "#A9C8AE"] },
  ],
  modes: "one",
  fonts: { heading: ["Limelight", [400]], text: ["Jost", [400, 500, 600]] },
  radius: "0rem",
  rules: [
    "Everything hangs on one centre axis: what stands on the left has its twin on the right. Text is centred, 18-20px.",
    "The h1 is one to five words in capitals, sized from its longest word. Capitals only in headings and door names.",
    "The Frame stands twice: around the first screen and the last call (address, hours, the button again). In between no boxes but the doors.",
    "One drawing in the fan (on its base line, fill-field-foreground), one behind each door: closed flat shapes, no loose ornaments.",
    "Vary: what stands in the fan, what the doors hide (rooms, acts, dishes, scents), three or five doors, what the medallions sort. For art nouveau the rays become petals.",
  ],
  sample: { about: "a dance palace", topic: /\b(?:danc|ball|jazz|revue)/i, names: [] },
  code: `// src/components/frame.tsx: two lines with stepped corners, around whatever it holds
const CORNERS = ["top-0 left-0", "top-0 right-0 rotate-90", "right-0 bottom-0 rotate-180", "bottom-0 left-0 -rotate-90"];
const EDGES = ["inset-x-16 top-0 h-3 border-y-2", "inset-x-16 bottom-0 h-3 border-y-2", "inset-y-16 left-0 w-3 border-x-2", "inset-y-16 right-0 w-3 border-x-2"];
export const TITLE = "font-display text-[clamp(30px,4.4vw,60px)] leading-tight tracking-[0.03em] text-balance uppercase";
export function Frame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("relative px-7 py-10 text-center md:px-16", className)}>
      {EDGES.map((edge) => <i key={edge} aria-hidden className={cn("pointer-events-none absolute border-primary", edge)} />)}
      {CORNERS.map((corner) => (
        <svg key={corner} aria-hidden viewBox="0 0 64 64" fill="none" strokeWidth="2" className={cn("pointer-events-none absolute size-16 stroke-primary", corner)}>
          <path d="M1 64V33H17V17H33V1H64" /><path d="M11 64V43H27V27H43V11H64" /><path d="M2 2h9v9H2z" className="fill-primary" />
        </svg>
      ))}
      {children}
    </div>
  );
}

// src/components/fan.tsx: rays in steps, the longest in the middle; children stand on its base line
export function Fan({ children }: { children: ReactNode }) {
  return (
    <div className="relative mx-auto w-full max-w-[min(680px,62dvh)]">
      <svg aria-hidden viewBox="-370 -480 740 480" className="block w-full">
        {Array.from({ length: 23 }, (_, index) => {
          const turn = index - 11, odd = Math.abs(turn) % 2;
          return <path key={index} d="M0 0L-29 -478H29Z" transform={"rotate(" + turn * 7.8 + ") scale(" + (1 - Math.abs(turn) * 0.024 - odd * 0.1) + ")"} className={odd ? "fill-field-2" : "fill-field-1"} />;
        })}
        <circle r="262" className="fill-background" /><circle r="246" className="fill-field-3" />
      </svg>
      <div className="absolute bottom-0 left-1/2 w-[31%] -translate-x-1/2">{children}</div>
    </div>
  );
}

// src/components/palace-front.tsx: the first screen
export function PalaceFront({ name, links, title, text, action, children }: { name: string; links: { href: string; label: string }[]; title: string; text: string; action: { href: string; label: string }; children: ReactNode }) {
  const longest = Math.max(8, ...title.split(" ").map((word) => word.length)), half = Math.ceil(links.length / 2);
  const side = (part: typeof links) => <nav className="hidden flex-1 justify-evenly text-lg font-medium md:flex">{part.map(({ href, label }) => <a key={href} href={href} className="flex min-h-11 items-center underline-offset-8 hover:underline">{label}</a>)}</nav>;
  return (
    <div className="p-3 md:p-5">
      <Frame className="flex min-h-[min(94dvh,880px)] flex-col justify-between gap-5">
        <header className="flex items-center justify-center">{side(links.slice(0, half))}<a href="#" className="flex min-h-11 items-center px-6 font-display text-2xl leading-tight text-balance">{name}</a>{side(links.slice(half))}</header>
        <Fan>{children}</Fan>
        <div>
          <h1 className="font-display leading-[1.02] tracking-[0.04em] text-balance uppercase" style={{ fontSize: "min(92px," + 88 / longest + "vw)" }}>{title}</h1>
          <p className="mx-auto mt-5 max-w-[32em] text-lg leading-snug text-balance md:text-xl">{text}</p>
          <a href={action.href} className="mt-7 inline-flex h-14 items-center rounded-lg bg-primary px-9 text-lg font-semibold text-primary-foreground hover:bg-foreground hover:text-background">{action.label}</a>
        </div>
      </Frame>
    </div>
  );
}

// src/components/doors.tsx: three or five; at first the middle one is open
type Door = { id: string; name: string; value: string; text: string; picture: ReactNode };
export function Doors({ title, doors }: { title: string; doors: Door[] }) {
  const [open, setOpen] = useState(Math.floor(doors.length / 2));
  return (
    <section className="mx-auto max-w-[1240px] px-5 py-16 text-center md:px-10 md:py-28">
      <h2 className={TITLE}>{title}</h2>
      <div className="mt-12 grid grid-cols-1 gap-10 md:auto-cols-fr md:grid-flow-col md:gap-8">
        {doors.map(({ id, name, value, text, picture }, index) => {
          const on = index === open;
          return (
            <article key={id}>
              <svg aria-hidden viewBox="-60 -58 120 60" fill="none" strokeWidth="3" className="mx-auto w-24 stroke-primary">
                <path d="M-55 0A55 55 0 0 1 55 0Z" /><path d="M-42 0A42 42 0 0 1 42 0" /><path d="M0 0V-48" strokeWidth="5" className={cn("stroke-foreground duration-700 motion-safe:transition-transform", on ? "rotate-60" : "-rotate-60")} />
              </svg>
              <h3><button aria-expanded={on} aria-controls={id} onClick={() => setOpen(on ? -1 : index)} className="min-h-14 w-full py-3 font-display text-[26px] leading-tight uppercase underline-offset-8 hover:underline">{name}</button></h3>
              <div className={cn("relative overflow-hidden rounded-lg border-2 border-primary bg-card md:h-[540px]", on ? "h-[500px]" : "h-52")}>
                <div id={id} inert={!on} className="flex h-full flex-col items-center justify-between gap-4 px-12 py-8">
                  <div className="min-h-0 w-full flex-1">{picture}</div>
                  <p className="text-lg leading-snug text-balance">{text}</p><p className="font-display text-[28px]">{value}</p>
                </div>
                {["left-0", "right-0 -scale-x-100"].map((leaf, side) => (
                  <svg key={leaf} aria-hidden viewBox="0 0 100 300" preserveAspectRatio="xMaxYMid slice" onClick={() => setOpen(on ? -1 : index)} style={{ translate: on ? (side ? "86%" : "-86%") : "0" }} className={cn("absolute inset-y-0 h-full w-[50.4%] cursor-pointer bg-field-1 stroke-field-foreground duration-700 motion-safe:transition-[translate]", leaf)} fill="none" strokeWidth="1.5">
                    {[-75, -60, -45, -30, -15, 0, 15, 30, 45, 60, 75].map((turn) => <path key={turn} d="M42 150H-160M42 150H260" transform={"rotate(" + turn + " 100 150)"} />)}
                    <circle cx="100" cy="150" r="58" className="fill-field-2" /><circle cx="100" cy="150" r="40" className="fill-field-1" /><path d="M99.5 0V300" />
                  </svg>
                ))}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

// src/components/medallions.tsx: the picked one fills the list below
type Group = { id: string; label: string; mark: ReactNode; rows: { name: string; note: string; value: string }[] };
export function Medallions({ title, groups }: { title: string; groups: Group[] }) {
  const [picked, setPicked] = useState(0);
  return (
    <section className="mx-auto max-w-[1000px] px-5 pb-16 text-center md:pb-28">
      <h2 className={TITLE}>{title}</h2>
      <div className="relative mt-12 flex justify-evenly">
        <i aria-hidden className="absolute inset-x-0 top-8.5 h-3 border-y-2 border-primary md:top-12.5" />
        {groups.map(({ id, label, mark }, index) => (
          <button key={id} aria-pressed={index === picked} onClick={() => setPicked(index)} className="group relative flex flex-col items-center gap-5 text-lg underline-offset-8 hover:underline aria-pressed:font-semibold aria-pressed:underline md:text-xl">
            <span className="grid size-20 place-items-center rounded-full border-2 border-primary bg-background p-4 ring-2 ring-primary ring-offset-4 ring-offset-background group-aria-pressed:bg-field-3 md:size-28 md:p-6">{mark}</span>{label}
          </button>
        ))}
      </div>
      <ul className="mt-12 grid gap-7">{groups[picked].rows.map(({ name, note, value }) => (
        <li key={name} className="grid grid-cols-1 items-center gap-x-8 gap-y-1 md:grid-cols-[1fr_auto_1fr]">
          <p className="text-xl font-semibold md:text-right">{name}<span className="block text-lg leading-snug font-normal text-balance text-muted-foreground">{note}</span></p>
          <i aria-hidden className="size-3 rotate-45 bg-primary max-md:hidden" />
          <p className="font-display text-[28px] md:text-left">{value}</p>
        </li>
      ))}</ul>
    </section>
  );
}`,
};
