import type { DesignKit } from "./kit";

export const largePrint: DesignKit = {
  look: "large and clear, for older people and anyone unsure with phones or weak in sight: quiet colours, very large words, the one thing that is next with one wide button, then the rest of the day as a plain list, nothing hidden",
  asked: /\b(?:(?:big|large|huge|bigger|larger) (?:text|letters|print|type|font|buttons?|words)|easy to read|(?:old|elderly|older) (?:people|person|parents?|man|woman|father|mother|dad|mum|mom)|elderly|seniors|for my grand(?:ma|pa|mother|father|parents?)|(?:bad|weak|poor) (?:eyes|eyesight|sight)|(?:confused|lost|scared|nervous|not good|bad) (?:by|with|at|of) (?:the |his |her |their |smart ?)?(?:phones?|computers?|technology|apps?|tech)|not (?:very )?tech(?:nical|[- ]savvy)|(?:aged?|(?:father|mother|dad|mum|mom|uncle|aunt|grand\w+|he|she),?(?: who)?(?: is)?(?: now)?) (?:6[5-9]|[7-9]\d)|(?:6[5-9]|[7-9]\d)[- ]years?[- ]old)\b/gi,
  subject: /\b(?:medicines?|medications?|pills?|tablets? to take|carers?|caregivers?|hearing|eyesight|care home)\b/gi,
  site: true,
  themes: [
    { light: ["#FAF7F0", "#FFFFFF", "#1F1D1A", "#504B44", "#5E2F1C", "#FFFFFF"], dark: ["#1C1A17", "#292621", "#F7F3EA", "#CFC7BA", "#F0C48A", "#241505"], fields: ["#F3DFB8", "#DCE5CF", "#F1D3C5"], dimFields: ["#B09C74", "#98A587", "#B2958A"] },
    { light: ["#F7F5F2", "#FFFFFF", "#1E1C1F", "#4F4A50", "#6B2338", "#FFFFFF"], dark: ["#1B1A1C", "#28262A", "#F5F2F3", "#CCC5C9", "#EFB3BF", "#2B0C15"], fields: ["#F0D9DC", "#E6E1CC", "#D9E3E2"], dimFields: ["#B2969B", "#A5A088", "#93A2A1"] },
  ],
  fonts: { heading: ["Atkinson Hyperlegible", [400, 700]] },
  radius: "1rem",
  rules: [
    "Made for a grown-up who reads slowly or is unsure with phones: calm and respectful. No creatures, toy shapes, points or baby talk.",
    "One column, max-w-3xl px-5. Text 22px or more, the h1 clamp(34px,5vw,48px) font-bold leading-[1.1]. The main button fills the width of its panel and is the largest thing on it; every button says in full what happens (I took the white pill).",
    "NextThing is the first screen: what, when, one button. After a press the page says what happened, with Undo that stays for as long as the page is open.",
    "Nothing hidden: no hamburger menu, icon without a word, swipe, hover or message that vanishes. At most three pages, as words at the top; every page has a wide Back to today.",
    "What a helper does (adding, changing, deleting, lists of days) stands on a page of its own, For helpers, never on this person's screens.",
    "Dates and times as people say them (this evening, at 8). Colour never stands alone: done has a tick and the word Done.",
    "Vary: what the day is made of, a photo of the thing beside its name, a wide button that calls a relative (tel: link, only with a number they gave).",
  ],
  sample: { about: "things to take or do on a day", topic: /\b(?:medicine|medication|pill)/i, names: [] },
  code: `// src/components/next-thing.tsx
export function NextThing({ when, title, text, action, photo, onDone }: { when: string; title: string; text?: string; action: string; photo?: { src: string; alt: string }; onDone: () => void }) {
  return (
    <section className="rounded-2xl bg-field-1 p-6 text-field-foreground md:p-10">
      <p className="text-2xl font-bold">{when}</p>
      <h1 className="mt-2 text-[clamp(34px,5vw,48px)] leading-[1.1] font-bold text-balance">{title}</h1>
      {text && <p className="mt-4 text-[22px] leading-normal">{text}</p>}
      {photo && <img src={photo.src} alt={photo.alt} className="mt-6 aspect-video w-full rounded-xl object-cover" />}
      <button onClick={onDone} className="mt-8 min-h-28 w-full rounded-xl border-3 border-field-foreground bg-primary px-6 py-5 text-[30px] leading-tight font-bold text-primary-foreground hover:underline">{action}</button>
    </section>
  );
}

// src/components/just-done.tsx: stays until the next press, so nobody has to be quick
export function JustDone({ text, onUndo }: { text: string; onUndo: () => void }) {
  return (
    <div role="status" className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-2xl border-3 border-foreground p-5 text-[22px]">
      <p className="flex items-center gap-3 font-bold"><Check aria-hidden className="size-8 shrink-0" strokeWidth={3} />{text}</p>
      <button onClick={onUndo} className="min-h-14 rounded-xl border-2 border-foreground px-6 font-bold max-sm:w-full">Undo</button>
    </div>
  );
}

// src/components/day-list.tsx: the parts of the day in order, all open
type Item = { id: string; time: string; title: string; done: boolean };
export function DayList({ parts, onToggle }: { parts: { name: string; items: Item[] }[]; onToggle: (id: string) => void }) {
  return (
    <>{parts.map(({ name, items }) => (
      <section key={name} className="mt-12">
        <h2 className="text-[32px] font-bold">{name}</h2>
        <ul className="mt-3 divide-y-2 divide-border border-y-2 border-border">{items.map(({ id, time, title, done }) => (
          <li key={id} className="grid grid-cols-1 items-center gap-x-6 gap-y-3 py-5 text-[22px] sm:grid-cols-[1fr_auto]">
            <div><p className="font-bold">{title}</p><p className="text-muted-foreground">{time}</p></div>
            <button aria-pressed={done} onClick={() => onToggle(id)} aria-label={title + ", " + (done ? "done" : "not done yet")} className={cn("flex min-h-16 items-center justify-center gap-3 rounded-xl border-3 border-foreground px-6 font-bold sm:min-w-52", done && "border-transparent bg-field-2 text-field-foreground")}>
              {done && <Check aria-hidden className="size-7" strokeWidth={3} />}{done ? "Done" : "Not yet"}
            </button>
          </li>
        ))}</ul>
      </section>
    ))}</>
  );
}

// src/components/top-words.tsx: at most three pages, as words
export function TopWords({ name, pages, current }: { name: string; pages: { href: string; label: string }[]; current: string }) {
  return (
    <header className="flex flex-wrap items-center gap-x-8 gap-y-2 py-6 text-[22px]">
      <span className="mr-auto font-bold max-sm:w-full">{name}</span>
      {pages.map(({ href, label }) => <a key={href} href={href} aria-current={href === current ? "page" : undefined} className="py-3 font-bold underline-offset-8 hover:underline aria-[current=page]:underline aria-[current=page]:decoration-4">{label}</a>)}
    </header>
  );
}`,
};
