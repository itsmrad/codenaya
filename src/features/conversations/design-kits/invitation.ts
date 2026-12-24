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
    "The drawing comes from this feast's own words: balloons on strings over a birthday table, boats in the harbour for a wedding by the sea, lit windows for a neighbours' evening. The still part is large and calm; the small thing is bright and wide enough for two letters: never a candle or a flower stem. It lies on the still part or can float. The drawing may bring two or three colours of its own (leaves, wood, water).",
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

// src/components/growing-picture.tsx: one thing for everyone who comes; the newest one drops in
const SPOTS = [[215, 245], [330, 150], [455, 220], [150, 380], [285, 345], [400, 330], [545, 330], [215, 480], [350, 470], [480, 455], [590, 455], [120, 270], [560, 205], [300, 560], [430, 570], [100, 490], [245, 130], [640, 360], [400, 95], [520, 560]];
const initials = (name: string) => { const words = name.trim().split(/\\s+/); return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase(); };
export function GrowingPicture({ label, guests, newest }: { label: string; guests: { id: string; name: string }[]; newest?: string }) {
  // More guests than spots: the latest take the place of the first.
  const from = Math.max(0, guests.length - SPOTS.length);
  return (
    <svg id="picture" viewBox="0 -30 700 890" preserveAspectRatio="xMidYMax meet" role="img" aria-label={label} className="block w-full overflow-visible max-md:mt-6 md:h-dvh md:max-h-[900px] md:self-end">
      <Still />
      {guests.slice(from).map(({ id, name }, index) => (
        <g key={id} transform={"translate(" + SPOTS[(from + index) % SPOTS.length].join(" ") + ")"}>
          <g className={id === newest ? "motion-safe:animate-[land_.7s_cubic-bezier(.2,1.4,.4,1)]" : ""}><Thing /><text y="10" textAnchor="middle" className="fill-field-foreground text-[27px] font-bold">{initials(name)}</text></g>
        </g>
      ))}
    </svg>
  );
}
// theme file: @keyframes land { from { transform: translateY(-120px) scale(.3); opacity: 0; } }

function Still() {
  return (
    <g>
      {/* DRAW HERE the large still part, x 40 to 660, from y 20 down to y 860: one outline people name at once, in 2 or 3 near shades so that it stays calm. Then set SPOTS to 20 places on it, 90 apart, where such a thing belongs */}
    </g>
  );
}
function Thing() {
  return (
    <g>
      {/* DRAW HERE one small thing that sits on it, centred on 0,0, 66 to 76 wide and high, 60 wide where the letters stand: one closed outline, className="fill-field-1", one detail at its edge, the middle free for two letters */}
    </g>
  );
}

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
