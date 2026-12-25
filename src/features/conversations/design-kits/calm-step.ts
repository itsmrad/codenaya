import type { DesignKit } from "./kit";

export const calmStep: DesignKit = {
  look: "one calm step: for people who are tired, stressed or soon overwhelmed, a soft, nearly empty page with one round shape that breathes slowly, one sentence, one small thing to do, everything else folded away",
  asked: /\b(?:calm(?:ing|er)?|soothing|relax(?:ing|ed)?|peaceful|gentle(?! (?:on|colou?r))|slow (?:pace|design)|overwhelm(?:ed|ing)|anxi(?:ous|ety)|panic(?![- ](?:button|alarm|switch|bar|room|buying))|burn(?:t|ed)? ?out|stress(?:ed|ful)?\b(?![- ]?test)|(?:can'?t|cannot|hard to) (?:focus|sleep|concentrate)|adhd)\b/gi,
  subject: /\b(?:anxiety|panic(?![- ](?:button|alarm|switch|bar|room|buying))|stress(?![- ]?test)|breath(?:e|ing)?|meditations?|mindful(?:ness)?|sleep|grief|therapy|self-?care|mental health|rest|worr(?:y|ies)|burnout|relaxation)\b/gi,
  themes: [
    { light: ["#F5EEE4", "#FFFBF5", "#3B3028", "#695A4E", "#8A5640", "#FFFFFF"], dark: ["#262120", "#312B29", "#EDE4DA", "#BFB1A5", "#D9AE95", "#2B1A10"], fields: ["#EBCFB9", "#E6C9C6", "#DDD8BC"], dimFields: ["#CBB09C", "#A78D8B", "#9C9880"] },
    { light: ["#F6EBE8", "#FFFAF8", "#3D2C2E", "#6E5759", "#8C4F58", "#FFFFFF"], dark: ["#282123", "#332A2D", "#EFE3E3", "#C3B0B2", "#DBA9AF", "#2E161A"], fields: ["#EAC6C6", "#EBD2B8", "#D5D9C6"], dimFields: ["#CDAFB0", "#A9937C", "#979B88"] },
  ],
  fonts: { heading: ["Literata", [400, 500]], text: ["Figtree", [400, 500, 600]] },
  radius: "1.75rem",
  rules: [
    "One thing at a time: OneStep fills the first screen, centred, max-w-xl. No sidebar, tabs, badges, numbers in red or pop-ups. A link in plain words at the bottom opens the rest (Later).",
    "The sentence is clamp(30px,4.4vw,48px) font-normal leading-[1.2]; other text 18-20px leading-[1.6]. One filled button, 56px high; beside it always a quiet way out (Not now).",
    "Words are short and kind and ask, never order. Doing nothing is fine: no streaks, scores, countdowns, sums of minutes, large numbers, overdue marks or lists of what was missed; an empty day is an open page.",
    "Promise nothing about health and give no diagnosis. If the app is about distress, keep one quiet line on every page: talk to somebody you trust or a local helpline; do not make up a number.",
    "Movement is slow (over 600ms) and little: only the breathing shape goes on by itself, and it stands still with reduced motion. No sound without a press.",
    "Vary: what breathes (a circle, a leaf, a wave, a window with evening light), and what the one thing is.",
  ],
  sample: { about: "small steps on a hard day", topic: /\b(?:calm|stress|anxi)/i, names: [] },
  code: `// src/components/breathing.tsx: 4 seconds in, 6 out; still with reduced motion
export function Breathing({ children }: { children?: ReactNode }) {
  return (
    <div className="relative mx-auto grid size-64 place-items-center md:size-80">
      <span aria-hidden className="absolute inset-0 rounded-full bg-field-1/45 motion-safe:animate-[breathe_10s_ease-in-out_infinite]" />
      <span aria-hidden className="absolute inset-9 rounded-full bg-field-1 motion-safe:animate-[breathe_10s_ease-in-out_infinite]" />
      <div className="relative max-w-36 text-center md:max-w-44 text-xl leading-snug font-semibold text-field-foreground">{children}</div>
    </div>
  );
}
// theme file: @keyframes breathe { 0%, 100% { transform: scale(.82); } 40% { transform: scale(1); } }

// src/components/one-step.tsx: one thing; "Not now" brings another and asks nothing
type Step = { id: string; ask: string; why?: string; action: string };
export function OneStep({ step, inside, onDo, onSkip }: { step?: Step; inside: string; onDo: (id: string) => void; onSkip: (id: string) => void }) {
  return (
    <section aria-live="polite" className="mx-auto grid min-h-[84dvh] max-w-xl content-center justify-items-center gap-9 px-5 py-12 text-center">
      <Breathing>{inside}</Breathing>
      <div key={step?.id} className="motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-700">
        <h1 className="font-display text-[clamp(30px,4.4vw,48px)] leading-[1.2] text-balance">{step ? step.ask : "That is enough for now."}</h1>
        {step?.why && <p className="mt-4 text-lg leading-[1.6] text-muted-foreground">{step.why}</p>}
      </div>
      {step && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button onClick={() => onDo(step.id)} className="h-14 rounded-full bg-primary px-8 text-lg font-semibold whitespace-nowrap text-primary-foreground transition-opacity duration-500 hover:opacity-90">{step.action}</button>
          <button onClick={() => onSkip(step.id)} className="h-14 rounded-full px-6 text-lg font-medium whitespace-nowrap text-muted-foreground transition-colors duration-500 hover:bg-secondary">Not now</button>
        </div>
      )}
    </section>
  );
}

// src/components/pick-one.tsx: how something feels, as soft shapes that grow; words, no numbers
export function PickOne({ ask, options, picked, onPick }: { ask: string; options: string[]; picked?: string; onPick: (option: string) => void }) {
  return (
    <fieldset className="mx-auto max-w-xl px-5 text-center">
      <legend className="mx-auto mb-6 font-display text-3xl">{ask}</legend>
      <div className="flex items-end justify-center gap-2 md:gap-5">{options.map((option, index) => (
        <button key={option} aria-pressed={picked === option} onClick={() => onPick(option)} className="group grid min-w-0 flex-1 justify-items-center gap-3 rounded-3xl py-3 text-base font-medium">
          <span aria-hidden className="rounded-full bg-field-2 ring-primary ring-offset-4 ring-offset-background transition-all duration-700 group-aria-pressed:ring-3" style={{ width: 26 + index * 9, height: 26 + index * 9 }} />{option}
        </button>
      ))}</div>
    </fieldset>
  );
}

// src/components/later.tsx: the rest, closed until somebody wants it
export function Later({ title, items }: { title: string; items: { id: string; text: string }[] }) {
  return (
    <details className="mx-auto max-w-xl px-5 pb-16">
      <summary className="mx-auto grid h-12 w-fit cursor-pointer list-none place-items-center rounded-full px-6 text-lg text-muted-foreground underline-offset-4 hover:underline">{title}</summary>
      <ul className="mt-4 rounded-[28px] bg-card p-3">{items.map(({ id, text }) => <li key={id} className="px-5 py-4 text-lg leading-snug">{text}</li>)}</ul>
    </details>
  );
}`,
};
