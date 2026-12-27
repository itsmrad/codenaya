import type { DesignKit } from "./kit";

export const photoNames: DesignKit = {
  look: "photo names: one photo fills the first screen, over it a list of very large names; pointing at a name brings up its photo",
  asked: /\b(?:cinematic|full-?screen|photo-?led)\b/gi,
  subject: /\b(?:(?<!(?:stock|share|crypto|investment|property) )portfolios?|photograph(?:y|ers?)|architects?|architecture|artists?|film-?makers?|(?:photo|design|architecture|film|art) studios?|exhibitions?|stylists?|case studies)\b/gi,
  site: true,
  themes: [
    { light: ["#F6F4EE", "#FFFFFF", "#111110", "#5B5952", "#111110", "#F6F4EE"], fields: ["#E3DCCB", "#D9C3B0"] },
    { light: ["#F3ECE4", "#FFFAF4", "#24120C", "#68544A", "#7A2A18", "#FFF4EA"], fields: ["#E8D3BF", "#E0B9A4"] },
    { light: ["#171512", "#23201B", "#F6F1E7", "#B8AFA0", "#F2C879", "#1E170A"], fields: ["#F2C879", "#D8CDB8"] },
  ],
  modes: "one",
  fonts: { heading: ["Host Grotesk", [400, 500, 600]] },
  radius: "0rem",
  rules: [
    "First screen: min-h-dvh, the person's name is the h1, small at the top left (text-base font-medium, not display size), the photo under a plain dark layer, white text. The names are clamp(40px,6.7vw,98px) font-medium leading-[1.02] tracking-[-0.055em], the picked one full white and moved in by 26px. One sentence on what the person does and one fact at the bottom.",
    "Second screen: the ground, py-28, an h2 at clamp(40px,5.2vw,76px), then photos of different sizes: 7 to 5 columns, the second starts 150px lower, the third goes across. Square corners, no cards, captions as name and year.",
    "Last: bg-foreground text-background, one line and one enormous underlined link that says what it does (Write to us), the address small below it.",
    "Photos must be the user's own or real ones that fit the names. Where there is none, a flat field in its place and size; never a grey box with an icon.",
    "Vary: four to six names, where the list stands, the order of large and small photos.",
  ],
  sample: { about: "one person's work", topic: /\b(?:portfolio|photograph)/i, names: [] },
  code: `// src/components/photo-names.tsx
type Work = { id: string; title: string; place: string; year: string; src?: string; alt: string };
const Photo = ({ src, alt, className }: { src?: string; alt: string; className: string }) => (src ? <img src={src} alt={alt} className={cn("object-cover", className)} /> : <div role="img" aria-label={alt} className={cn("bg-field-2", className)} />);
export function PhotoNames({ name, links, works, line, fact }: { name: string; links: { href: string; label: string }[]; works: Work[]; line: string; fact: string }) {
  const [picked, setPicked] = useState(0), [touched, setTouched] = useState(false);
  // Goes on by itself until someone points at a name.
  useEffect(() => {
    if (touched || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setPicked((now) => (now + 1) % works.length), 4500);
    return () => clearInterval(timer);
  }, [touched, works.length]);
  const pick = (index: number) => { setTouched(true); setPicked(index); };
  return (
    <section className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-black text-white">
      {works.map(({ id, src }, index) => <Photo key={id} src={src} alt="" className={cn("absolute inset-0 -z-20 size-full transition duration-700", index === picked ? "opacity-100" : "scale-105 opacity-0")} />)}
      <div aria-hidden className="absolute inset-0 -z-10 bg-black/60" />
      <header className="flex gap-8 px-5 py-7 text-base font-medium whitespace-nowrap md:px-11"><h1 className="mr-auto min-w-0 whitespace-normal"><a href="#">{name}</a></h1>{links.map(({ href, label }) => <a key={href} href={href} className="-my-2.5 flex min-h-11 items-center underline-offset-4 hover:underline">{label}</a>)}</header>
      <ul className="mt-auto px-5 md:px-11">
        {works.map(({ id, title, place }, index) => (
          <li key={id}>
            <a href={"#" + id} onMouseEnter={() => pick(index)} onFocus={() => pick(index)} className={cn("flex flex-wrap items-baseline gap-x-5 text-[clamp(40px,6.7vw,98px)] leading-[1.02] font-medium tracking-[-0.055em] transition-all duration-300", index === picked ? "md:pl-6" : "text-white/70")}>
              {title}<small className={cn("text-lg font-normal tracking-normal", index !== picked && "invisible")}>{place}</small>
            </a>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap justify-between gap-x-8 gap-y-2 px-5 pt-10 pb-8 text-lg md:px-11"><p className="max-w-md">{line}</p><p>{fact}</p></div>
    </section>
  );
}

// src/components/work-grid.tsx
export function WorkGrid({ title, works }: { title: string; works: Work[] }) {
  return (
    <section className="px-5 py-20 md:px-11 md:py-28">
      <h2 className="mb-14 max-w-[12em] text-[clamp(40px,5.2vw,76px)] leading-none font-medium tracking-[-0.05em] text-balance">{title}</h2>
      <div className="grid grid-cols-1 gap-x-7 gap-y-10 md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] md:gap-y-[70px]">
        {works.map(({ id, title: name, place, year, src, alt }, index) => (
          <figure key={id} id={id} className={cn(index % 3 === 1 && "md:pt-[150px]", index % 3 === 2 && "md:col-span-2")}>
            <Photo src={src} alt={alt} className={cn("h-80 w-full", index % 3 === 2 ? "md:h-[680px]" : "md:h-[560px]")} />
            <figcaption className="flex justify-between gap-4 pt-3.5 font-medium">{name}<span className="font-normal text-muted-foreground">{place}, {year}</span></figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}`,
};
