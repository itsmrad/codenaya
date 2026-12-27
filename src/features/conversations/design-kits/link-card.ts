import type { DesignKit } from "./kit";

export const linkCard: DesignKit = {
  look: "one person or place on one screen: a huge round badge, the drawing cut out in it and the name in fat letters around it; thick rows come in from the right edge along its curve, each does something else",
  asked: /\b(?:link[- ]?in[- ]?bio|bio (?:link|page)|link ?tree|(?:all )?my links|links? page|one link for|(?:digital|online|virtual) (?:business |visiting |contact )?card|(?:business|visiting|calling) card|(?:save|add) (?:my |the )?(?:number|contact)|vcard|page (?:to show )?when i meet people|(?:my|our) (?:profile|contact) page|badge|roundel)\b/gi,
  subject: /\b(?:link[- ]in[- ]bio|business cards?|visiting cards?|contact pages?|(?:personal|artist|speaker|team|public) profiles?|profile pages?|artist pages?|opening hours|menu cards?|kiosks?|food ?trucks?|ice cream (?:van|parlou?r)|barbers?|tattooists?|busk(?:ers?|ing)|(?:one|single)[- ]page (?:site|website) for (?:me|my))\b/gi,
  site: "only",
  themes: [
    { light: ["#A9D8F2", "#FFFFFF", "#141A2B", "#38445A", "#B3122F", "#FFFFFF"], fields: ["#FFD04A", "#FF9FB0", "#BFE07A"] },
    { light: ["#FFC93C", "#FFFFFF", "#21130A", "#5B4218", "#7A1537", "#FFF3D6"], fields: ["#9BD3EE", "#FF9A76", "#F6B7D0"] },
    { light: ["#F7B1BE", "#FFFFFF", "#2A0D18", "#64323F", "#5B1026", "#FFE9B8"], fields: ["#FFCF52", "#A6D9C0", "#FF9472"] },
  ],
  modes: "one",
  fonts: { heading: ["Titan One", [400]], text: ["Albert Sans", [500, 600, 700, 800]] },
  radius: "1.5rem",
  rules: [
    "All of it is one screen on a computer. The ring holds the name and at most 26 characters; the first row (size 1.9) says plainly who this is and what one gets, with save and share.",
    "4 to 7 rows with names of 1 to 4 words, no two alike: hours that know if it is open (size 1.4), the next date, an address to copy, links with a drawing. Leave out what there is not; no social icons.",
    "Vary: the ring (plain, scalloped, double), which rows, their order and heights.",
  ],
  sample: { about: "a man who tunes pianos", topic: /\bpianos?/i, names: [] },
  code: `// src/lib/give.ts: a file that phones open themselves
const give = (file: string, type: string, lines: string[]) => {
  const link = document.createElement("a");
  Object.assign(link, { download: file, href: URL.createObjectURL(new Blob([lines.join("\\r\\n")], { type })) }).click();
};
const plain = (text: string) => text.replace(/[,;]/g, "\\\\$&");

// src/components/badge.tsx: the name around the drawing
const around = (radius: number, sweep: 0 | 1) => { const x = radius * 0.82, y = 400 + radius * 0.572; return ["M", 400 - x, y, "A", radius, radius, 0, sweep, sweep, 400 + x, y].join(" "); };
export function Badge({ name, line, children }: { name: string; line: string; children: ReactNode }) {
  const big = Math.min(122, 1650 / name.length), small = Math.min(48, 1150 / line.length);
  return <>
    <h1 className="sr-only">{name}, {line}</h1>
    <svg viewBox="0 0 800 800" aria-hidden className="block w-full">
      <path id="over" d={around(334 - big * 0.35, 1)} fill="none" /><path id="under" d={around(334 + small * 0.35, 0)} fill="none" />
      <clipPath id="disc"><circle cx="400" cy="400" r="272" /></clipPath>
      <circle cx="400" cy="400" r="398" className="fill-primary" />
      <g clipPath="url(#disc)"><path d="M0 0h800v800H0z" className="fill-field-1" />{children /* DRAW HERE: the person from the chest up, or the place; from 128 to 672 both ways, flat shapes */}</g>
      <circle cx="400" cy="400" r="272" fill="none" strokeWidth="10" className="stroke-primary-foreground" />
      <g textAnchor="middle" className="fill-primary-foreground">
        <text fontSize={big} className="font-display"><textPath href="#over" startOffset="50%">{name}</textPath></text>
        <text fontSize={small} fontWeight="700"><textPath href="#under" startOffset="50%">{line}</textPath></text>
      </g>
    </svg>
  </>;
}

// src/components/link-card.tsx: rows follow the curve; size is a share of the height
export function LinkCard({ children, rows }: { children: ReactNode; rows: { size: number; row: ReactNode }[] }) {
  const all = rows.reduce((sum, { size }) => sum + size, 0);
  const middle = (index: number) => rows.slice(0, index).reduce((sum, { size }) => sum + size, rows[index].size / 2) / all * 2 - 1;
  return (
    <main className="overflow-x-clip p-5 [--disc:min(52vw,max(660px,95dvh))] xl:flex xl:min-h-dvh xl:items-center xl:pr-0 xl:pl-9">
      <div className="mx-auto max-w-lg xl:mx-0 xl:w-(--disc) xl:max-w-none xl:shrink-0">{children /* the Badge */}</div>
      <ul className="mx-auto mt-6 flex max-w-lg flex-col gap-3 xl:mt-0 xl:mr-0 xl:-ml-[calc(var(--disc)/2)] xl:h-(--disc) xl:max-w-none xl:flex-1">
        {rows.map(({ size, row }, index) => <li key={index} style={{ flexGrow: size, "--in": Math.sqrt(1 - (middle(index) * 0.88) ** 2) / 2 } as React.CSSProperties} className="grid xl:ml-[calc(var(--disc)*var(--in)+28px)] xl:basis-0">{row}</li>)}
      </ul>
    </main>
  );
}

// src/components/rows.tsx
const ROW = "flex min-h-20 w-full items-center gap-4 rounded-l-[2.5rem] px-5 py-3.5 text-left text-lg leading-snug max-xl:rounded-r-[2.5rem] xl:gap-5 xl:pr-7 xl:pl-10";
const Words = ({ big, small }: { big: string; small: string }) => <span aria-live="polite" className="min-w-0 flex-1"><b className="block font-display text-2xl leading-tight font-normal md:text-[32px]">{big}</b>{small}</span>;
export function Hello({ text, contact }: { text: string; contact: Record<"name" | "phone" | "email" | "address", string> }) {
  const [said, setSaid] = useState("Share"), { name, phone, email, address } = contact;
  const share = () => (navigator.share ? navigator.share({ url: location.href }) : navigator.clipboard.writeText(location.href).then(() => setSaid("Link copied"))).catch(() => {});
  return (
    <div className="flex flex-col justify-center gap-5 pb-4 text-lg font-bold xl:pr-9 xl:pl-4">
      <p className="text-[22px] leading-snug font-semibold md:text-[26px]">{text}</p>
      <div className="flex flex-wrap gap-3"><button onClick={() => give(name + ".vcf", "text/vcard", ["BEGIN:VCARD", "VERSION:3.0", "N:" + plain(name), "FN:" + plain(name), "TEL:" + phone, "EMAIL:" + email, "ADR:;;" + plain(address) + ";;;;", "URL:" + location.href, "END:VCARD"])} className="h-13 rounded-full bg-primary px-7 text-primary-foreground">Save contact</button><button onClick={share} className="h-13 rounded-full border-2 border-foreground px-7">{said}</button></div>
    </div>
  );
}

// Monday first, "18:00-02:00" or null; zone is where the place stands
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export function HoursRow({ hours, zone }: { hours: (string | null)[]; zone: string }) {
  const [now, setNow] = useState(0), [picked, setPicked] = useState<number>();
  // Hours since midnight before Monday
  useEffect(() => { const date = new Date(new Date().toLocaleString("en-US", { timeZone: zone })); setNow(((date.getDay() + 6) % 7) * 24 + date.getHours() + date.getMinutes() / 60); }, [zone]);
  const spans = hours.flatMap((text, day) => { if (!text) return []; const [from, to] = text.split("-").map((time) => Number(time.slice(0, 2)) + Number(time.slice(3)) / 60); return { day, text, from: day * 24 + from, to: day * 24 + to + (to > from ? 0 : 24) }; });
  const open = spans.find(({ from, to }) => (now >= from && now < to) || now + 168 < to), next = spans.find(({ from }) => from > now) ?? spans[0];
  const first = Math.min(...spans.map(({ from }) => from % 24)), all = Math.max(...spans.map(({ day, to }) => to - day * 24)) - first;
  return (
    <section className={cn(ROW, "bg-card max-md:flex-col max-md:items-stretch")}>
      <Words big={open ? "Open now" : "Closed now"} small={picked !== undefined ? DAYS[picked] + ": " + (hours[picked]?.replace("-", " to ") ?? "closed") : open ? "Until " + open.text.slice(6) : "Opens " + DAYS[next.day] + " at " + next.text.slice(0, 5)} />
      <div className="flex">{DAYS.map((name, index) => { const span = spans.find((one) => one.day === index); return (
        <button key={name} aria-label={name} aria-pressed={index === (picked ?? Math.floor(now / 24))} onClick={() => setPicked(index)} className="group flex-1 font-bold aria-pressed:underline md:w-11">
          <span className="relative mx-auto mb-1 block h-18 w-1 bg-border">{span && <i className="absolute -inset-x-2 bg-field-2 group-aria-pressed:bg-primary" style={{ top: ((span.from % 24 - first) / all) * 100 + "%", height: ((span.to - span.from) / all) * 100 + "%" }} />}</span>{name[0]}
        </button>
      ); })}</div>
    </section>
  );
}

// at is "2027-01-14T19:30"; shows the first one still to come
export function DateRow({ dates }: { dates: { at: string; title: string; place: string }[] }) {
  const [now, setNow] = useState("");
  useEffect(() => setNow(new Date().toISOString()), []);
  const next = dates.find(({ at }) => at > now);
  if (!next) return null;
  const { at, title, place } = next, stamp = at.replace(/[-:]/g, "") + "00";
  return (
    <button onClick={() => give(title + ".ics", "text/calendar", ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:card", "BEGIN:VEVENT", "UID:" + stamp, "DTSTAMP:" + stamp, "DTSTART:" + stamp, "SUMMARY:" + plain(title), "LOCATION:" + plain(place), "END:VEVENT", "END:VCALENDAR"])} className={cn(ROW, "bg-field-1 text-field-foreground")}>
      <span aria-hidden className="font-display text-[64px] leading-none">{Number(at.slice(8, 10))}</span>
      <Words big={title} small={new Date(at).toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" }) + " at " + at.slice(11) + ", " + place} /><CalendarPlus aria-label="Add to calendar" className="size-7" />
    </button>
  );
}

export function CopyRow({ text, note }: { text: string; note: string }) {
  const [copied, setCopied] = useState(false), Icon = copied ? Check : Copy;
  return <button onClick={() => navigator.clipboard.writeText(text).then(() => setCopied(true))} className={cn(ROW, "bg-field-3 text-field-foreground")}><Words big={text} small={copied ? "Copied" : note} /><Icon className="size-7" /></button>;
}

export function LinkRow({ href, label, note, strong, children }: { href: string; label: string; note: string; strong?: boolean; children?: ReactNode }) {
  return <a href={href} className={cn(ROW, strong ? "bg-foreground text-background" : "border-2 border-foreground xl:border-r-0")}>{children /* DRAW HERE: size-16, one thing on a bg-field-2 circle, or nothing */}<Words big={label} small={note} /><ArrowRight className="size-7" /></a>;
}`,
};
