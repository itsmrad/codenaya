import type { DesignKit } from "./kit";

export const invitation: DesignKit = {
  look: "invitation: two names in a huge display serif on one warm flat colour, beside them one big drawing on which every answer adds a small thing with the guest's initials",
  asked: /\b(?:invitation-?like|festive|celebratory)\b/gi,
  subject: /\b(?:weddings?|birthday(?! reminder)|invitations?(?! codes?)|rsvps?|anniversary|baby shower|(?<!third[- ])party|parties|events?(?![- ](?:logs?|logging|track|stream|driven|handl|sourc|manag|calendar|loop))|guest ?list|fundrais(?:er|ing)|charity|donations?|reunion)\b/gi,
  site: true,
  themes: [
    { light: ["#F6BFA4", "#FFFFFF", "#3D0F14", "#672A2C", "#3D0F14", "#FFFFFF"], fields: ["#FFD52E", "#F58A5B", "#A9C98B"] },
    { light: ["#FBDD8C", "#FFFDF6", "#2E160C", "#63422F", "#2E160C", "#FFFDF6"], fields: ["#FF8A66", "#F7B9C4", "#A9CFC6"] },
    { light: ["#F3C3D1", "#FFFAF7", "#3B0B22", "#692C47", "#3B0B22", "#FFFAF7"], fields: ["#FF9F43", "#FFD968", "#B7D3A0"] },
  ],
  modes: "one",
  fonts: { heading: ["Gloock", [400]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "1.5rem",
  rules: [
    "First screen: names at the left, the drawing at the right down to the bottom edge, no header and no menu. On phones the drawing stands under the button.",
    "The drawing: take the one that fits the feast (CAKE, TREE, HOUSE) and change its colours and details. Draw your own only when none fits, in the same form: still part, a thing wide enough for two letters, spots that all lie on the still part, 80 apart.",
    "Every answer is saved in the app's data and shows up on the drawing at once. The page shows initials only; full names, food and refusals are for the hosts.",
    "Three bands: the ground, the day on bg-card, the answer on bg-field-1. No cards, 2px lines, round buttons.",
    "Words are short and warm. Dates, times and the place are real text, never part of the drawing.",
    "Vary: what grows, what the joining word is (and, turns, for), what the second band tells (the day, the way there, what the money does).",
  ],
  sample: { about: "a wedding page", topic: /\b(?:wedding|married)/i, names: [] },
  code: `// src/components/hero.tsx: who and what, never who sends it: a couple joined by "and"; a birthday as name, "turns", age
export function Hero({ first, joiner, second, text, action, children }: { first: string; joiner: string; second: string; text: ReactNode; action: string; children: ReactNode }) {
  const long = Math.max(first.length, second.length) > 8;
  return (
    <section className="grid grid-cols-1 items-center overflow-hidden md:min-h-dvh md:grid-cols-[1fr_1.05fr]">
      <div className="px-5 pt-11 md:py-14 md:pl-[5vw]">
        <h1 className={cn(long ? "text-[clamp(46px,6vw,92px)]" : "text-[clamp(68px,9.4vw,146px)]", "font-display leading-[0.88] font-normal tracking-[-0.03em]")}>
          <span className="block">{first}</span> <span className="my-[0.18em] block pl-[0.1em] text-[0.5em] tracking-normal">{joiner}</span> <span className="block">{second}</span>
        </h1>
        <p className="mt-8 mb-7 max-w-md text-[21px] leading-snug md:text-2xl">{text}</p>
        <a href="#answer" className="inline-flex h-14 items-center rounded-full bg-primary px-7 text-lg font-semibold whitespace-nowrap text-primary-foreground transition-transform hover:-translate-y-0.5">{action}</a>
      </div>
      {children}
    </section>
  );
}

// src/components/drawings.tsx: the thing is centred on 0,0; every spot "x y" lies on the still part
type Drawing = { still: ReactNode; thing: ReactNode; spots: string[] };
export const CAKE: Drawing = {
  still: <>
    <path d="M318 740h64l34 120H284zM40 716h620v26H40z" className="fill-foreground" />
    {[[90, 456, 520, 262], [168, 268, 364, 190], [246, 100, 208, 170]].map(([x, y, w, h]) => <g key={y}>
      <rect x={x} y={y} width={w} height={h} className="fill-card" /><rect x={x + w - 52} y={y} width="52" height={h} className="fill-foreground/8" />
      {[50, 78, 58, 88, 64, 50, 78, 58, 88, 64].slice(0, w / 52).map((drip, i) => <rect key={i} x={x + i * 52} y={y - 10} width="52.5" height={drip} rx="26" className="fill-field-2" />)}
      <rect x={x - 8} y={y - 14} width={w + 16} height="40" rx="20" className="fill-field-2" />
    </g>)}
    <path d="M342 26h16v60h-16z" className="fill-field-3" /><path d="M350-22c16 20 16 40 0 40s-16-20 0-40z" className="fill-field-1" />
  </>,
  thing: <><circle r="33" className="fill-field-1" /><circle r="27" fill="none" strokeWidth="3.5" strokeDasharray="0 9.4" strokeLinecap="round" className="stroke-field-foreground/45" /></>,
  spots: "306 578,438 408,482 578,262 408,350 214,174 668,438 668,130 578,350 408,526 668,570 578,262 668,218 578,350 668,394 578".split(","),
};

let seed = 11;
const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const LEAVES = Array.from({ length: 330 }, () => {
  const turn = next() * 6.283, out = Math.sqrt(next()) * 290;
  return [\`translate(\${Math.round(330 + Math.cos(turn) * out)} \${Math.round(335 + Math.sin(turn) * out * 0.94)}) rotate(\${Math.round(next() * 360)})\`, ["#2F5D34", "#4C8048", "#24482A"][Math.floor(next() * 3)]];
});
export const TREE: Drawing = {
  still: <>
    <path d="M306 860C330 800 336 720 334 560H358C356 720 362 800 386 860z" fill="#5B3320" />
    {LEAVES.map(([at, green], i) => <g key={i} transform={at}><path d="M0 0C14-24 48-24 68 0 48 24 14 24 0 0z" fill={green} /><path d="M6 0H57" className="stroke-background/55" /></g>)}
  </>,
  thing: <><path d="M-2-46h5v20h-5z" fill="#5B3320" /><path d="M0-30C24-30 33-10 33 6 33 26 18 38 7 41 5 48-5 48-7 41-18 38-33 26-33 6-33-10-24-30 0-30z" className="fill-field-1" /></>,
  spots: "285 345,440 215,350 470,215 245,545 330,330 150,215 480,400 330,540 440,150 380,455 440,530 230,290 560,125 285,435 535,245 130,412 125,130 475".split(","),
};

const WINDOWS = "285 410,415 530,155 530,545 410,415 290,155 290,285 650,545 650,155 410,545 770,285 530,415 410,545 290,155 770,415 650,285 290,155 650,545 530".split(",");
export const HOUSE: Drawing = {
  still: <>
    <path d="M470 60h56v120h-56z" className="fill-field-2" /><path d="M60 210L350 20 640 210z" className="fill-foreground" /><path d="M90 210h520v650H90z" className="fill-card" />
    {WINDOWS.map((at) => <g key={at} transform={\`translate(\${at})\`}><path d="M-54-40H54v80H-54z" className="fill-field-3" /><path d="M-36-40h72v88h-72z" className="fill-card" /><path d="M-32-40h30v34h-30zM2-40h30v34H2zM-32-2h30v42h-30zM2-2h30v42H2z" className="fill-foreground/80" /></g>)}
    <path d="M300 860V762a50 50 0 0 1 100 0v98z" className="fill-field-2" /><circle cx="382" cy="808" r="5" className="fill-foreground" />
  </>,
  thing: <path d="M-32-40h64v80h-64z" className="fill-field-1" />,
  spots: WINDOWS,
};

// src/components/growing-picture.tsx: one thing for everyone who comes; the newest one drops in
const initials = (name: string) => { const words = name.trim().split(/\\s+/); return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase(); };
export function GrowingPicture({ label, guests, newest, drawing: { still, thing, spots } }: { label: string; guests: { id: string; name: string }[]; newest?: string; drawing: Drawing }) {
  // More guests than spots: the latest take the place of the first.
  const from = Math.max(0, guests.length - spots.length);
  return (
    <svg id="picture" viewBox="0 -30 700 890" preserveAspectRatio="xMidYMax meet" role="img" aria-label={label} className="block w-full overflow-visible max-md:mt-6 md:h-dvh md:max-h-[900px] md:self-end">
      {still}
      {guests.slice(from).map(({ id, name }, index) => (
        <g key={id} transform={"translate(" + spots[(from + index) % spots.length] + ")"}>
          <g className={id === newest ? "motion-safe:animate-[land_.7s_cubic-bezier(.2,1.4,.4,1)]" : ""}>{thing}<text y="10" textAnchor="middle" className="fill-field-foreground text-[27px] font-bold">{initials(name)}</text></g>
        </g>
      ))}
    </svg>
  );
}
// theme file: @keyframes land { from { transform: translateY(-120px) scale(.3); opacity: 0; } }

// src/components/the-day.tsx
export function TheDay({ title, rows }: { title: string; rows: { time: string; name: string; text: string }[] }) {
  return (
    <section className="bg-card px-5 py-20 md:px-[5vw] md:py-28">
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 md:grid-cols-[1fr_1.5fr] md:gap-16">
        <h2 className="font-display text-[clamp(42px,5vw,72px)] leading-none tracking-[-0.035em] text-balance">{title}</h2>
        <ol className="border-y-2 border-foreground">{rows.map(({ time, name, text }) => (
          <li key={time + name} className="grid grid-cols-[92px_1fr] gap-4 border-foreground py-5 text-lg not-first:border-t-2 md:grid-cols-[130px_1fr]"><time className="font-display text-[27px] leading-tight md:text-3xl">{time}</time><p><b className="block text-[22px] leading-snug font-semibold">{name}</b>{text}</p></li>
        ))}</ol>
      </div>
    </section>
  );
}

// src/components/answer.tsx: count is a sentence with the number and what the small things are; asks are more questions with a choice, for people who come
type Reply = { name: string; coming: boolean; choices: Record<string, string> };
const PILL = "grid h-[52px] cursor-pointer place-items-center rounded-full border-2 border-field-foreground px-6 font-semibold whitespace-nowrap hover:bg-background/40 has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-3 has-focus-visible:outline-offset-3";
function Choice({ ask, options, onPick }: { ask: string; options: string[]; onPick?: (option: string) => void }) {
  return (
    <fieldset><legend className="mb-2.5 font-semibold">{ask}</legend><div className="flex flex-wrap gap-2.5">{options.map((option, index) => (
      <label key={option} className={PILL}><input type="radio" name={ask} value={option} defaultChecked={index === 0} onChange={() => onPick?.(option)} className="sr-only" />{option}</label>
    ))}</div></fieldset>
  );
}
export function Answer({ count, text, yes, no, asks, thanks, onSend }: { count: string; text: string; yes: string; no: string; asks: { ask: string; options: string[] }[]; thanks: (reply: Reply) => string; onSend: (reply: Reply) => Promise<void> }) {
  const [coming, setComing] = useState(true), [sent, setSent] = useState<Reply>(), [state, setState] = useState<"" | "sending" | "failed">("");
  const send = async (form: FormData) => {
    const reply = { name: String(form.get("name")).trim(), coming, choices: Object.fromEntries(coming ? asks.map(({ ask }) => [ask, String(form.get(ask))]) : []) };
    if (!reply.name) return;
    setState("sending");
    try { await onSend(reply); setSent(reply); } catch { setState("failed"); }
  };
  return (
    <section id="answer" className="bg-field-1 px-5 py-20 text-field-foreground md:px-[5vw] md:py-28">
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-10 md:grid-cols-2 md:gap-16">
        <div><h2 className="font-display text-[clamp(42px,5vw,72px)] leading-none tracking-[-0.035em] text-balance">{count}</h2><p className="mt-5 max-w-md text-xl">{text}</p></div>
        {sent ? (
          <div role="status"><p className="font-display text-[clamp(30px,3.4vw,46px)] leading-tight tracking-tight text-balance">{thanks(sent)}</p>{sent.coming && <a href="#picture" className="mt-5 inline-block text-lg font-semibold underline underline-offset-4">Look at the picture</a>}</div>
        ) : (
          <form onSubmit={(event) => { event.preventDefault(); void send(new FormData(event.currentTarget)); }} className="grid grid-cols-1 gap-6 text-lg">
            <label className="font-semibold">Your name<input name="name" required maxLength={80} autoComplete="name" placeholder="First and last name" className="mt-1 block h-[62px] w-full border-b-[3px] border-field-foreground bg-transparent font-display text-[28px] font-normal placeholder:text-field-foreground/65" /></label>
            <Choice ask="Are you coming?" options={[yes, no]} onPick={(option) => setComing(option === yes)} />
            {coming && asks.map((question) => <Choice key={question.ask} {...question} />)}
            {state === "failed" && <p role="alert" className="font-semibold">That did not arrive. Please send it again.</p>}
            <button disabled={state === "sending"} className="h-14 justify-self-start rounded-full bg-primary px-8 font-semibold text-primary-foreground">{state === "sending" ? "Sending" : "Send"}</button>
          </form>
        )}
      </div>
    </section>
  );
}`,
};
