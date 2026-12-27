import type { DesignKit } from "./kit";

export const pixelQuest: DesignKit = {
  look: "pixel adventure: a village of coarse squares under a pixel headline, a small figure walks from house to house, whoever lives there talks in a wide box with a stepped border, with answers to pick",
  asked: /\b(?:pixel[- ](?:art )?(?:worlds?|villages?|towns?|landscapes?|scenes?|adventures?|quests?|maps?|characters?|rpg)|(?:8|16|eight|sixteen)[- ]?bit (?:adventure|world|village|landscape|story|rpg|look with a story)|(?:hand-?held|pocket) (?:console|game)|(?:old|retro) (?:adventure|role[- ]?playing) games?|(?:cosy|cozy) farm(?:ing)? game|rpg|role[- ]?play(?:ing)?(?: games?)?|visual novels?|text ?box(?:es)? like in (?:a |an old )?games?|dialogue (?:box|game)|walk (?:around|between|from place to place|through a (?:town|village|world))|point and click|(?:game ?boy|jrpg)(?:[- ]style)?)\b/gi,
  subject: /\b(?:adventure games?|visual novels?|text adventures?|(?:interactive|branching) (?:story|stories|fiction|tales?)|role[- ]?playing|dungeons?|treasure hunts?|scavenger hunts?|(?:language|vocabulary) (?:quest|adventure)|camp ?sites?|summer camps?|theme parks?|farm visits?|petting zoo|allotments?)\b/gi,
  site: true,
  themes: [
    { light: ["#F7E7B4", "#FFFBEB", "#1C2230", "#4F5262", "#9E2140", "#FFFFFF"], dark: ["#131A2A", "#1E283D", "#F8F0D8", "#B9C0CC", "#FFCF5A", "#1B1604"], fields: ["#8FD0EE", "#8FC46A", "#E3AE62", "#F0848A"], dimFields: ["#7FAECB", "#6FA35C", "#BD8E54", "#D9757C"] },
    { light: ["#C9D48A", "#E6EDBB", "#17301D", "#3C5432", "#2B2C10", "#E6EDBB"], dark: ["#111C12", "#1D2C1C", "#E1ECB6", "#AFBF8C", "#CBDB74", "#17200F"], fields: ["#D9E3A2", "#A5BA5B", "#8AA246", "#C5D27C"], dimFields: ["#A9B873", "#82974A", "#768A44", "#93A65A"] },
    { light: ["#FBD9BF", "#FFF5E4", "#3A1526", "#6F4350", "#7E1D42", "#FFF5E4"], dark: ["#28101B", "#3B1B29", "#FFEBD9", "#D9B0AC", "#FFB48F", "#28101B"], fields: ["#F9B8A2", "#E58A88", "#F4CE86", "#FF9F6B"], dimFields: ["#CF9384", "#BC7477", "#C7A56B", "#D98A62"] },
  ],
  modes: "one",
  fonts: { heading: ["Pixelify Sans", [500, 600, 700]], text: ["Nunito Sans", [500, 600, 700, 800]] },
  radius: "0rem",
  rules: [
    "First screen: a slim line with the name, the h1 in the sky that says what this is, the world, the box in the soil, which already talks.",
    "All drawings are Sprites on one grid; --u is one square, set on the page: [--u:5px] md:[--u:7px]. No curves.",
    "4 to 6 places, each a real section of this app. Who lives there says two sentences and offers two or three answers; the last leads on.",
    "Below: a bag, slots of pixel-box bg-card with sprite and name, the picked one large beside them; then rows of facts.",
    "Vary: the places, who lives there, the figure, the trees, what lies in the bag.",
  ],
  sample: { about: "a walk through a village", topic: /\b(?:village|adventure|quest)/i, names: [] },
  code: `// theme file: @utility pixel-box { box-shadow: 0 -5px 0 var(--foreground), 0 5px 0 var(--foreground), -5px 0 0 var(--foreground), 5px 0 0 var(--foreground), inset 0 -5px 0 rgb(0 0 0 / 0.12); outline-offset: 8px; }
// theme file: body { font-variant-ligatures: none; }
// theme file: @keyframes hop { 50% { translate: 0 calc(var(--u) * -1); } }

// src/components/sprite.tsx: a letter is a square, "." empty, a capital its colour in the shade
const field = (n: number) => "var(--field-" + n + ")";
const mix = (n: number, share: number, other: string) => "color-mix(in oklab, " + field(n) + " " + share + "%, " + other + ")";
const INK: Record<string, string> = { k: "var(--field-foreground)", w: mix(1, 14, "white"), s: mix(3, 30, "bisque"), S: mix(3, 40, "peru") };
[..."abcd"].forEach((letter, i) => { INK[letter] = field(i + 1); INK[letter.toUpperCase()] = mix(i + 1, 68, "var(--field-foreground)"); });
const u = (squares: number) => "calc(var(--u) * " + squares + ")";
export function Sprite({ rows, className }: { rows: string[]; className?: string }) {
  return (
    <svg viewBox={"0 0 " + rows[0].length + " " + rows.length} shapeRendering="crispEdges" aria-hidden className={cn("block shrink-0", className)} style={{ width: u(rows[0].length) }}>
      {Object.keys(INK).map((ink) => <path key={ink} fill={INK[ink]} d={rows.map((row, y) => [...row].map((letter, x) => (letter === ink ? "M" + x + " " + y + "h1v1h-1z" : "")).join("")).join("")} />)}
    </svg>
  );
}
const HERO = ["...kkkkkk...", "..kddddddk..", ".kddddddddk.", ".kkCCCCCCkk.", "..ksssssSk..", "..ksksskSk..", "..kssssSSk..", "...kkkkkk...", "..kaaaaaAk..", ".kskaaaAksk.", ".kskaaaAksk.", "..kBBkkBBk..", "..kBBkkBBk..", "..kkkkkkkk.."]; // DRAW HERE: your own figure

// src/components/talk-box.tsx
export type Place = { id: string; name: string; who: string; sprite: string[]; face: string[]; says: string; choices: { label: string; answer?: string; to?: string }[] };
export function TalkBox({ place: { who, face, says, choices }, onGo }: { place: Place; onGo: (id: string) => void }) {
  const [said, setSaid] = useState(says), [shown, setShown] = useState(0), [pick, setPick] = useState(0);
  useEffect(() => {
    setShown(matchMedia("(prefers-reduced-motion: reduce)").matches ? said.length : 0);
    const typing = setInterval(() => setShown((now) => Math.min(said.length, now + 2)), 35);
    return () => clearInterval(typing);
  }, [said]);
  const choose = (index: number) => { const { answer, to } = choices[index]; setPick(index); if (to) onGo(to); else if (answer) setSaid(answer); };
  return (
    <div className="pixel-box relative mx-auto grid max-w-[1200px] gap-x-9 gap-y-5 bg-card p-5 text-foreground pt-9 md:grid-cols-[auto_1fr_320px] md:p-7 md:pt-9">
      <h2 className="pixel-box absolute -top-7 left-4 bg-primary px-4 py-1.5 font-display text-2xl leading-tight text-primary-foreground">{who}</h2>
      <div className="pixel-box hidden self-start bg-field-1 pt-2 md:block"><Sprite rows={face /* DRAW HERE: 20 by 20, the head of who lives there, from the front */} /></div>
      <div className="min-h-32 max-w-[52ch] text-xl leading-relaxed font-semibold md:text-[22px]"><p aria-live="polite" className="sr-only">{said}</p><p aria-hidden>{said.slice(0, shown)}<span className="invisible">{said.slice(shown)}</span></p></div>
      <ul>{choices.map(({ label }, index) => (
        <li key={label}><button onClick={() => choose(index)} onFocus={() => setPick(index)} className={cn("flex min-h-12 w-full items-center gap-3 px-3 text-left text-lg font-extrabold", index === pick && "bg-primary text-primary-foreground")}><Play className={cn("size-4 shrink-0 fill-current", index !== pick && "invisible")} />{label}</button></li>
      ))}</ul>
    </div>
  );
}

// src/components/quest.tsx: the first screen; arrow keys walk, the view follows
const GAP = 48, EDGE = 26, KEY = "pixel-box grid h-16 w-20 place-items-center bg-card text-foreground";
const hills = (high: number) => "M0 60" + Array.from({ length: 100 }, (_, i) => "V" + Math.round(60 - high * (1 + Math.sin(i / 6 + high) / 2)) + "h4").join("") + "V60z";
export function Quest({ title, line, places, trees }: { title: string; line: string; places: Place[]; trees: string[][] }) {
  const [{ at, from }, setWay] = useState({ at: 0, from: 0 });
  const time = Math.abs(at - from) * 900, x = u(EDGE + GAP * at), wide = u(EDGE * 2 + GAP * (places.length - 1)), transition = "translate " + time + "ms steps(20)";
  const go = (to: number) => { if (to !== at && places[to]) setWay({ at: to, from: at }); };
  useEffect(() => {
    const onKey = ({ key, target }: KeyboardEvent) => { if (!(target as HTMLElement).closest("input, textarea")) go(at + ({ ArrowLeft: -1, ArrowRight: 1 }[key] ?? 0)); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <section>
      <div className="@container relative overflow-clip bg-field-1 pt-8 text-field-foreground">
        <svg viewBox="0 0 400 60" shapeRendering="crispEdges" aria-hidden className="absolute bottom-0 max-w-none" style={{ width: u(400) }}><path d={hills(32)} fill={mix(2, 45, field(1))} /><path d={hills(18)} fill={INK.B} /></svg>
        <div className="relative flex flex-wrap items-end justify-between gap-x-10 gap-y-3 px-5 md:px-11"><h1 className="max-w-[20ch] font-display text-[clamp(40px,5.6vw,80px)] leading-[0.95] font-bold text-balance">{title}</h1><p className="max-w-[28ch] text-xl font-bold">{line}</p></div>
        <div className="relative mt-6 motion-reduce:transition-none!" style={{ transition, width: "max(100cqw, " + wide + ")", translate: "min(0px, max(100cqw - " + wide + ", 50cqw - " + x + "))" }}>
          <ul className="relative" style={{ height: u(42) }}>{places.map(({ id, name, sprite }, index) => (
            <li key={id} className="absolute bottom-0 flex w-0 justify-center" style={{ left: u(EDGE + GAP * index) }}>
              <button tabIndex={Math.abs(index - at) > 1 ? -1 : 0} onClick={() => go(index)} aria-current={index === at} className="grid justify-items-center gap-3"><span className={cn("pixel-box px-3 py-1.5 text-lg leading-tight font-extrabold whitespace-nowrap", index === at ? "bg-primary text-primary-foreground" : "bg-card text-foreground")}>{name}</span><Sprite rows={sprite /* DRAW HERE: 24 to 34 wide, up to 32 high: outline k, two colours, shade on the right */} /></button>
              {places[index + 1] && <Sprite rows={trees[index % trees.length]} className="absolute bottom-0 left-[calc(var(--u)*24)] -translate-x-1/2" />}
            </li>
          ))}</ul>
          <div className="bg-field-2" style={{ height: u(9) }} />
          <div className="absolute bottom-2 motion-reduce:transition-none!" style={{ transition, translate: x }}><div key={at} className="motion-safe:animate-[hop_0.3s_steps(1)]" style={{ marginLeft: u(-16), animationIterationCount: time / 300 }}><Sprite rows={HERO} className={at < from ? "-scale-x-100" : ""} /></div></div>
        </div>
      </div>
      <div className="bg-field-3 px-5 pt-7 pb-10 text-field-foreground md:px-11 md:pt-14">
        <div className="mb-12 flex items-center justify-between text-xl font-extrabold md:hidden">
          <button aria-label="Walk left" onClick={() => go(at - 1)} className={KEY}><ArrowLeft className="size-7" /></button>{places[at].name}<button aria-label="Walk right" onClick={() => go(at + 1)} className={KEY}><ArrowRight className="size-7" /></button>
        </div>
        <TalkBox key={at} place={places[at]} onGo={(id) => go(places.findIndex((place) => place.id === id))} />
      </div>
    </section>
  );
}`,
};
