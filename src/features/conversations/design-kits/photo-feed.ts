import type { DesignKit } from "./kit";

export const photoFeed: DesignKit = {
  look: "photo feed: a warm near-black page, one column of large photos, place names and buttons shaped like trail signs in one bright colour, narrow heavy headlines, real advice under each photo",
  asked: /\b(?:outdoors?y|rugged)\b/gi,
  subject: /\b(?:communit(?:y|ies)|social (?:network|feed|app|media app)|(?:photo|activity|social) feed|forums?|(?:place|restaurant|cafe|café|hotel|hut|campsite|trail|travel) reviews?|reviews? of (?:places|restaurants|cafes|hotels|trails)|photo sharing|followers|travel (?:log|diary|tips))\b/gi,
  themes: [
    { light: ["#191512", "#26201B", "#F8F0E6", "#B9ADA0", "#FFC629", "#191512"], fields: ["#FFC629", "#F2825F", "#9FD8D2"] },
    { light: ["#1A1114", "#2A1D22", "#FAEFF2", "#C3AEB5", "#FF9A76", "#1A1114"], fields: ["#FF9A76", "#FFD34D", "#F5B8D0"] },
    { light: ["#F5EFE4", "#FFFFFF", "#1E1811", "#5C5243", "#B3321B", "#FFFFFF"], fields: ["#FFB52E", "#F2A48A", "#BFDCCB"] },
  ],
  modes: "one",
  fonts: { heading: ["Archivo Narrow", [500, 600, 700]], text: ["Archivo", [400, 500, 600, 700]] },
  radius: "0.375rem",
  rules: [
    "Page: grid-cols-1 xl:grid-cols-[230px_minmax(0,680px)_250px] gap-14, centred, straight on the ground. Filters left and a few facts right stay while the feed scrolls; below xl the filters are one row above the feed.",
    "A post: who and when, a photo at 4:3 (edge to edge on phones) with the place on a sign, a headline at 34px font-bold leading-[1.04] that is advice and not a title, one or two sentences, two buttons.",
    "Signs are the one shape of the app: the main button, the picked filter and the place name. All other corners are 6px, nothing is a pill or a circle except the stamp.",
    "Buttons say what a person did (I was here too), never a bare heart or thumb. Pressing it puts a stamp on the photo. Answers open under the post.",
    "Real photos only, with a true alt text; without one a flat field with the place in large type.",
    "Vary: the sign (a ticket, a price tag, a flag, a shop board), the words of the stamp, the facts at the right.",
  ],
  sample: { about: "walkers' places to sleep", topic: /\b(?:hut|camp|trail|hik|place)/i, names: [] },
  code: `// src/components/sign.ts: the arrow shape; clip-path cuts outlines off, so focus is an underline
export const SIGN = "[clip-path:polygon(0_0,calc(100%-20px)_0,100%_50%,calc(100%-20px)_100%,0_100%)] bg-primary font-bold text-primary-foreground outline-none focus-visible:underline focus-visible:decoration-2 focus-visible:underline-offset-4";

// src/components/feed-header.tsx
export function FeedHeader({ name, action, onAction }: { name: string; action: string; onAction: () => void }) {
  return (
    <header className="sticky top-0 z-10 flex items-center justify-between gap-4 bg-background px-5 py-3.5 md:px-10">
      <span className="min-w-0 font-display text-[22px] leading-none font-bold uppercase md:text-[27px]">{name}</span>
      <button onClick={onAction} className={cn(SIGN, "h-[46px] pr-9 pl-[18px] whitespace-nowrap transition-all hover:pr-11")}>{action}</button>
    </header>
  );
}

// src/components/filters.tsx
export function Filters({ title, names, picked, onPick }: { title: string; names: string[]; picked: string; onPick: (name: string) => void }) {
  return (
    <nav aria-label={title} className="flex gap-1.5 overflow-x-auto max-xl:-mx-5 max-xl:px-5 xl:sticky xl:top-24 xl:flex-col xl:self-start">
      <h2 className="mb-2 text-[17px] font-semibold max-xl:hidden">{title}</h2>
      {names.map((name) => <button key={name} aria-pressed={name === picked} onClick={() => onPick(name)} className={cn("h-11 shrink-0 text-left text-lg whitespace-nowrap", name === picked ? cn(SIGN, "pr-9 pl-3.5") : "font-semibold text-muted-foreground hover:text-foreground max-xl:px-2.5")}>{name}</button>)}
    </nav>
  );
}

// src/components/post.tsx: press is the words of the button before and after, stamp two short words
type PostData = { id: string; who: string; when: string; place: string; photo?: string; alt: string; title: string; text: string; count: number; mine: boolean; answers: { who: string; text: string }[] };
const FACES = ["bg-field-2", "bg-field-3", "bg-field-1"];
export function Post({ post, press, stamp, onPress, onAnswer }: { post: PostData; press: [string, string]; stamp: [string, string]; onPress: () => void; onAnswer: (text: string) => void }) {
  const { who, when, place, photo, alt, title, text, count, mine, answers } = post;
  const [open, setOpen] = useState(false), [draft, setDraft] = useState("");
  const button = "flex h-[46px] items-center gap-2.5 rounded-md px-4 font-semibold whitespace-nowrap";
  return (
    <article className="pb-14">
      <div className="mb-3.5 flex items-center gap-3"><span aria-hidden className={cn("grid size-[46px] place-items-center rounded-md text-xl font-bold text-field-foreground", FACES[who.length % FACES.length])}>{who[0]}</span><p className="leading-tight"><b className="block text-lg">{who}</b><span className="text-muted-foreground">{when}</span></p></div>
      <div className="relative max-md:-mx-5">
        {photo ? <img src={photo} alt={alt} loading="lazy" className="aspect-4/3 w-full object-cover md:rounded-md" /> : <div className="grid aspect-4/3 place-items-center bg-field-3 p-8 text-center font-display text-5xl font-bold text-field-foreground md:rounded-md">{place}</div>}
        {photo && <span className={cn(SIGN, "absolute top-5 left-0 flex h-[42px] max-w-[90%] items-center pr-9 pl-4")}><span className="truncate">{place}</span></span>}
        {mine && <span className="absolute right-5 bottom-5 grid size-[116px] -rotate-12 place-content-center rounded-full border-5 border-double border-primary bg-black/75 text-center font-display text-lg leading-tight font-bold text-white uppercase motion-safe:animate-in motion-safe:zoom-in-150">{stamp[0]}<br />{stamp[1]}</span>}
      </div>
      <h3 className="mt-4 mb-2 font-display text-[29px] leading-[1.04] font-bold text-balance md:text-[34px]">{title}</h3><p className="max-w-[36em] text-lg">{text}</p>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button aria-pressed={mine} onClick={onPress} className={cn(button, mine ? "bg-primary text-primary-foreground" : "bg-card")}>{press[mine ? 1 : 0]} <span className="tabular-nums">{count}</span></button>
        <button aria-expanded={open} onClick={() => setOpen(!open)} className={cn(button, "bg-card")}>{answers.length === 1 ? "1 answer" : answers.length ? answers.length + " answers" : "Answer"}</button>
      </div>
      {open && (
        <div className="mt-2.5 rounded-md bg-card px-5 pt-2 pb-[18px]">
          <ul className="divide-y divide-border">{answers.map((answer, index) => <li key={index} className="py-3"><b className="mr-2">{answer.who}</b>{answer.text}</li>)}</ul>
          <form className="mt-4 flex gap-2" onSubmit={(event) => { event.preventDefault(); if (draft.trim()) onAnswer(draft.trim()); setDraft(""); }}>
            <input value={draft} onChange={(event) => setDraft(event.target.value)} aria-label="Write an answer" placeholder="Write an answer" className="h-[46px] min-w-0 flex-1 rounded-md border border-input bg-background px-4 placeholder:text-muted-foreground" /><button className="rounded-md bg-primary px-4 font-bold text-primary-foreground">Send</button>
          </form>
        </div>
      )}
    </article>
  );
}`,
};
