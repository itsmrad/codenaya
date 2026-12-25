import { SITE_HEADER, type DesignKit } from "./kit";

export const soberSite: DesignKit = {
  look: "sober site: for law offices, practices and firms that must be trusted, a quiet paper page led by words, a plain serif headline that says who is helped and with what, the subjects as ruled lines that open, and how to reach the office always in sight",
  asked: /\b(?:serious|sober|trustworthy|reputable|respectable|formal|conservative|understated|(?:nothing|not)(?: too| very)? (?:flashy|fancy|loud|showy)|no[- ]nonsense)\b/gi,
  subject: /\b(?:law(?:yers?| office| firm| practice)|attorneys?|solicitors?|barristers?|advocates?|notary|legal|doctors?|physicians?|dentists?|clinic|medical practice|therapists?|psychologists?|accountants?|accounting|tax advis\w+|consult(?:ing|ants?|ancy)|insurance|advisors?|advisers?|funeral)\b/gi,
  site: "only",
  themes: [
    { light: ["#F8F6F1", "#FFFFFF", "#22201C", "#5C574D", "#22201C", "#FFFFFF"], fields: ["#E6DFD0", "#DDE0D6"] },
    { light: ["#F9F6F3", "#FFFFFF", "#251B1B", "#62524F", "#5B1F27", "#FFFFFF"], fields: ["#EADCD6", "#E4DECF"] },
    { light: ["#F5F5F3", "#FFFFFF", "#1D2023", "#555A5E", "#2C3338", "#FFFFFF"], fields: ["#DEE1E1", "#E7E0D2"] },
  ],
  modes: "one",
  fonts: { heading: ["Source Serif 4", [400, 600]], text: ["Public Sans", [400, 500, 600]] },
  radius: "0.25rem",
  rules: [
    "The first screen holds the firm's name, what it does and how to reach it. No drawing of a building, no colourful headline. It works without any photo. A real portrait or picture of the office may stand beside the people; without one their name is large type. No stock handshakes, scales or skylines.",
    "Invent nothing about the firm: no names, awards, years, numbers, clients, ratings or quotes the user did not give. Where a fact is missing, a clear placeholder in square brackets ([Office address]), and tell the user which ones to fill.",
    "The h1 is clamp(40px,5.6vw,76px) font-normal leading-[1.06] tracking-[-0.02em], one plain sentence about the visitor's problem, not about excellence. Text 19px leading-[1.65], at most 640px wide.",
    "Order: SiteHeader with the phone number as its action, Opening, Matters, how it goes in three or four numbered sentences, the people, Reach.",
    "Lines are 1px in the text colour. No cards, shadows, badges, icons in circles or movement beyond opening a line. 96-128px between sections.",
    "Say plainly what a first talk costs or that it is to be asked, and what to do when it is urgent.",
    "Vary: what the ruled lines hold (subjects, treatments, questions), the side column (hours, languages, who answers), the tone of the paper.",
  ],
  sample: { about: "an office that helps people with a problem", topic: /\b(?:law|legal|doctor|consult)/i, names: [] },
  code: `${SITE_HEADER}

// src/components/opening.tsx: words at the left, the way in at the right
export function Opening({ title, text, call, aside }: { title: string; text: string; call: { href: string; label: string }; aside: { name: string; text: string }[] }) {
  return (
    <section className="mx-auto grid w-full max-w-[1360px] grid-cols-1 gap-12 px-5 pt-14 pb-20 md:grid-cols-[1fr_300px] md:gap-20 md:px-11 md:pt-24 md:pb-28">
      <div>
        <h1 className="max-w-[19ch] font-display text-[clamp(40px,5.6vw,76px)] leading-[1.06] tracking-[-0.02em] text-balance">{title}</h1>
        <p className="mt-8 max-w-[640px] text-[19px] leading-[1.65] text-muted-foreground">{text}</p>
        <a href={call.href} className="mt-10 inline-flex min-h-14 items-center rounded-sm bg-primary px-8 text-lg font-semibold text-primary-foreground underline-offset-4 hover:underline">{call.label}</a>
      </div>
      <dl className="self-end border-t border-foreground">{aside.map(({ name, text: value }) => <div key={name} className="border-b border-border py-4"><dt className="text-base text-muted-foreground">{name}</dt><dd className="mt-0.5 text-lg font-medium">{value}</dd></div>)}</dl>
    </section>
  );
}

// src/components/matters.tsx: one line per subject; it opens in place and works without script
export function Matters({ title, items }: { title: string; items: { name: string; short: string; text: string; bring?: string }[] }) {
  return (
    <section className="bg-card">
      <div className="mx-auto grid max-w-[1360px] grid-cols-1 gap-10 px-5 py-20 md:grid-cols-[300px_1fr] md:gap-20 md:px-11 md:py-28">
        <h2 className="font-display text-[clamp(32px,3.4vw,46px)] leading-[1.12]">{title}</h2>
        <div className="border-t border-foreground">{items.map(({ name, short, text, bring }) => (
          <details key={name} className="group border-b border-border">
            <summary className="grid cursor-pointer list-none grid-cols-[1fr_auto] items-baseline gap-x-6 gap-y-1 py-6 md:grid-cols-[1fr_1fr_auto]">
              <span className="font-display text-[26px] leading-tight group-hover:underline group-hover:decoration-1 group-hover:underline-offset-6">{name}</span>
              <span className="text-lg text-muted-foreground max-md:row-start-2">{short}</span>
              <Plus aria-hidden className="size-5 self-center transition-transform duration-300 group-open:rotate-45" />
            </summary>
            <div className="max-w-[640px] pb-8 text-[19px] leading-[1.65]"><p>{text}</p>{bring && <p className="mt-4"><b className="font-semibold">What to bring: </b>{bring}</p>}</div>
          </details>
        ))}</div>
      </div>
    </section>
  );
}

// src/components/reach.tsx: the last section; every way leads to a person
export function Reach({ title, urgent, ways }: { title: string; urgent?: string; ways: { name: string; value: string; href?: string; note?: string }[] }) {
  return (
    <section id="contact" className="bg-field-1 text-field-foreground">
      <div className="mx-auto max-w-[1360px] px-5 py-20 md:px-11 md:py-28">
        <h2 className="max-w-[20ch] font-display text-[clamp(34px,4.4vw,60px)] leading-[1.08] text-balance">{title}</h2>
        {urgent && <p className="mt-6 max-w-[640px] text-[19px] leading-[1.65] font-medium">{urgent}</p>}
        <dl className="mt-14 grid grid-cols-1 gap-8 border-t border-field-foreground pt-8 md:grid-cols-3">{ways.map(({ name, value, href, note }) => (
          <div key={name}><dt className="text-base">{name}</dt><dd className="mt-1 text-[22px] leading-snug font-semibold">{href ? <a href={href} className="underline decoration-1 underline-offset-6 hover:decoration-2">{value}</a> : value}</dd>{note && <dd className="mt-1 text-base">{note}</dd>}</div>
        ))}</dl>
      </div>
    </section>
  );
}`,
};
