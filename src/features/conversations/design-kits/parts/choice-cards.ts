import type { Part } from "./part";

export const choiceCards: Part = {
  needs: /\b(?:(?:choice|option|radio|selectable|picture|image) cards?|cards? (?:to (?:choose|pick|select)|as (?:radio|checkbox)(?:es|s)?)|(?:choose|pick|select) (?:a|an|your|one|the|between) (?:\w+ )?(?:plan|package|size|flavou?r|room|extras?|toppings?|box|option|kit|bundle)s?|add-?ons|configurators?|build your own|quiz with pictures)\b/i,
  from: "shadcn/ui 4.24.1, MIT, © 2023 shadcn; Mantine UI (ImageCheckboxes) 1375044, MIT, © 2022 Vitaly Rtischev",
  code: `// src/components/choice-cards.tsx: the whole card is a radio, with many a checkbox. gone: "Sold out"
// Adapted from shadcn/ui (MIT, © shadcn) and Mantine UI (MIT, © Vitaly Rtischev)
type Choice = { id: string; title: string; line: string; price: string; art: React.ReactNode; gone?: string };
export function ChoiceCards({ question, choices, chosen, onChange, many, error }: { question: string; choices: Choice[]; chosen: string[]; onChange: (chosen: string[]) => void; many?: boolean; error?: string }) {
  return (
    <fieldset>
      <legend className="font-display text-4xl font-semibold">{question}</legend>
      {error && <p role="alert" className="mt-4 bg-field-2 px-5 py-3 text-lg font-semibold text-field-foreground">{error}</p>}
      <div className="mt-6 grid gap-4 sm:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
        {choices.map(({ id, title, line, price, art, gone }) => {
          const on = chosen.includes(id);
          return (
            <label key={id} className={cn("relative flex gap-4 rounded-3xl border border-border bg-card p-4 sm:flex-col", on && "bg-primary text-primary-foreground", gone && "border-dashed text-muted-foreground")}>
              <input type={many ? "checkbox" : "radio"} name={question} checked={on} disabled={!!gone} onChange={() => onChange(!many ? [id] : on ? chosen.filter((other) => other !== id) : [...chosen, id])} className="absolute inset-0 appearance-none rounded-3xl" />
              <span className={cn("grid w-24 shrink-0 place-items-center overflow-hidden rounded-2xl bg-field-1 sm:h-44 sm:w-full", gone && "opacity-40")}>{art}</span>
              <span className="flex flex-1 flex-wrap items-end justify-between gap-y-2">
                <span className="w-full"><b className="block text-2xl">{title}</b>{line}</span>
                <b className="text-2xl">{gone ?? price}</b>
                {!gone && <span className="grid size-9 place-items-center rounded-full border-2 border-current">{on && <Check />}</span>}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}`,
};
