import type { DesignKit } from "./kit";

export const bigButtons: DesignKit = {
  look: "big buttons: a sky-blue scene, one friendly drawn creature, one question at a time, huge coloured answer buttons with a solid lower edge, a path of steps at the bottom",
  asked: /\b(?:for (?:kids|children|toddlers)|child-?friendly|playful|gamified learning|fun and friendly)\b/gi,
  subject: /\b(?:kids?|child(?:ren)?|toddlers?|preschool|lessons?|spelling|maths?|multiplication|reading practice|quiz(?:zes)?|flashcards?|language learning|vocabulary)\b/gi,
  theme: {
    fits: "children, lessons, short daily practice",
    light: ["#BFE8F5", "#FFFDF3", "#20310F", "#3F5430", "#20310F", "#FFFDF3"],
    dark: ["#10202A", "#1B303C", "#FFFDF3", "#B5CBD4", "#FFD21A", "#20310F"],
    fields: ["#FFD21A", "#FF9F7A", "#9BE08A", "#FFB3D1"],
  },
  fonts: { heading: ["Baloo 2", [500, 600, 700, 800]] },
  radius: "2rem",
  rules: [
    "One screen without scrolling: header with the name and the score, the question left and the creature right, four answers in a row (two by two on a phone), the path at the bottom.",
    "Question clamp(48px,6.4vw,88px) font-extrabold leading-[0.92]; all other text 20px or more, few words. Targets at least 58px high.",
    "Every button has a solid darker lower edge and sinks when pressed. A right answer makes the creature hop and fills a step; a wrong one is said kindly and can be tried again.",
    "Vary: the creature, the place (garden, sea, space), the path's shape and what is counted.",
  ],
  sample: "sums with a frog",
  code: `// src/components/answers.tsx
const LOOKS = ["bg-field-1", "bg-field-2", "bg-field-3", "bg-field-4"];
export function Answers({ options, wrong, onAnswer }: { options: string[]; wrong: string[]; onAnswer: (option: string) => void }) {
  return (
    <div className="col-span-full grid grid-cols-2 gap-4 lg:grid-cols-4">
      {options.map((option, index) => wrong.includes(option)
        ? <span key={option} className="grid h-26 place-items-center rounded-[32px] border-4 border-dashed border-foreground/50 text-xl font-bold md:h-34">Not {option}</span>
        : (
          <button key={option} onClick={() => onAnswer(option)}
            className={cn("h-26 rounded-[32px] text-[52px] leading-none font-extrabold text-field-foreground shadow-[0_11px_0_rgb(0_0_0/0.28)] transition duration-100 hover:-translate-y-0.5 active:translate-y-2 active:shadow-[0_3px_0_rgb(0_0_0/0.28)] md:h-34", LOOKS[index % LOOKS.length])}>{option}</button>
        ))}
    </div>
  );
}

// src/components/creature.tsx: flat shapes, two moods
export function Creature({ happy }: { happy: boolean }) {
  return (
    <svg viewBox="0 0 400 340" aria-hidden="true" className={cn("max-h-[440px] w-full", happy && "motion-safe:animate-[hop_.55s_2]")}>
      <ellipse cx="200" cy="318" rx="140" ry="16" fill="#8CCBDD" />
      <path d="M70 300c-40 0-44-44-8-52 6-88 60-138 138-138s132 50 138 138c36 8 32 52-8 52z" fill="#69BE5A" />
      <ellipse cx="200" cy="262" rx="84" ry="42" fill="#D6F0A8" />
      <circle cx="132" cy="100" r="44" fill="#69BE5A" /><circle cx="268" cy="100" r="44" fill="#69BE5A" />
      <circle cx="132" cy="98" r="29" fill="#FFFDF3" /><circle cx="268" cy="98" r="29" fill="#FFFDF3" />
      <circle cx="138" cy="102" r="14" fill="#20310F" /><circle cx="262" cy="102" r="14" fill="#20310F" />
      <path d={happy ? "M140 176q60 62 120 0z" : "M150 184q50 26 100 0"} fill={happy ? "#20310F" : "none"} stroke="#20310F" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
// theme file: @keyframes hop { 50% { transform: translateY(-46px) rotate(-4deg); } }

// src/components/step-path.tsx: done has a tick, the current one is larger
export function StepPath({ total, done }: { total: number; done: number }) {
  return (
    <ol className="flex justify-center gap-2 rounded-t-[50%_26px] bg-[#69BE5A] px-3 py-6 md:gap-4" aria-label={"Question " + Math.min(done + 1, total) + " of " + total}>
      {Array.from({ length: total }, (_, index) => (
        <li key={index} className={cn("grid size-9 place-items-center rounded-full text-lg font-extrabold text-field-foreground md:size-13 md:text-2xl", index < done ? "bg-field-1" : index === done ? "scale-120 bg-white" : "bg-[#A5DB9A]")}>
          {index < done ? <Check aria-label="Done" className="size-6" strokeWidth={4} /> : index + 1}
        </li>
      ))}
    </ol>
  );
}`,
};
