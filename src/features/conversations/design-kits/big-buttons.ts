import type { DesignKit } from "./kit";

export const bigButtons: DesignKit = {
  look: "big buttons: for children and for learning by play, one flat bright scene, one friendly drawn creature, one question at a time, huge coloured answer buttons with a solid lower edge, a path of steps at the bottom",
  asked: /\b(?:for (?:my )?(?:small |little |young )?(?:kids|children|toddlers|little one)|(?:[2-9]|two|three|four|five|six|seven|eight|nine)[- ]years?[- ]olds?|(?:son|daughter|nephew|niece|grandson|granddaughter),?(?: who)?(?: is)? [2-9]\b(?![.:]\d)|child-?friendly|playful|gamified learning|fun and friendly)\b/gi,
  subject: /\b(?:kids?|child(?:ren)?|toddlers?|preschool|kindergarten|lessons?|spelling|maths?|multiplication|reading practice|quiz(?:zes)?|flashcards?|language learning|vocabulary)\b/gi,
  themes: [
    { light: ["#BFE8F5", "#FFFDF3", "#20310F", "#3F5430", "#20310F", "#FFFDF3"], dark: ["#10202A", "#1B303C", "#FFFDF3", "#B5CBD4", "#FFD21A", "#20310F"], fields: ["#FFD21A", "#FF9F7A", "#9BE08A", "#FFB3D1"] },
    { light: ["#FFE38A", "#FFFDF3", "#33210A", "#5F4717", "#33210A", "#FFFDF3"], dark: ["#2A1D0A", "#3F2D13", "#FFF6DC", "#DCC69A", "#FFD21A", "#33210A"], fields: ["#FF9F7A", "#9BE08A", "#8FD8F0", "#FFB3D1"] },
  ],
  fonts: { heading: ["Baloo 2", [500, 600, 700, 800]] },
  radius: "2rem",
  rules: [
    "One screen without scrolling: header with the name and the score, the question left and the creature right, four answers in a row (two by two on a phone), the path at the bottom.",
    "Question clamp(48px,6.4vw,88px) font-extrabold leading-[0.92]; all other text 20px or more, few words. Targets at least 58px high.",
    "Every button has a solid darker lower edge and sinks when pressed. A right answer makes the creature hop and fills a step; a wrong one is said kindly and can be tried again.",
    "For a game the four buttons are its moves, the scene moves with them, and nobody can lose: a miss is a friendly wobble. The path counts what was found.",
    "Vary: the creature, the place (garden, sea, space), the path's shape and what is counted.",
  ],
  sample: { about: "questions with four answers", topic: /\b(?:quiz|question)/i, names: [] },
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
      {/* DRAW HERE: this app's own animal, robot or thing with a face, 5 to 9 flat shapes, 260 to 300 wide, standing at y 310 */}
      {/* Two round eyes with dark pupils about 130 apart; the mouth is a filled open smile when happy, a small curved line when not */}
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
