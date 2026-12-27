import type { Part } from "./part";
export const starRating: Part = {
  needs: /\b(?:ratings?|star reviews?|(?:customer|guest|product|book|film|movie|recipe|restaurant) reviews?|leave a review|(?:five|half|[1-5])[- ]stars?|rate (?:and review|(?:a|the|this|each|every) \w+))\b/i,
  from: "Mantine 9.9.2, MIT, © 2021 Vitaly Rtishchev; daisyUI 5.8.3, MIT, © 2020 Pouya Saadeghi",
  code: `// src/components/star-rating.tsx: Stars shows a value in half stars, StarInput asks for 1 to 5 (0 is no answer)
// Adapted from Mantine (MIT, © Vitaly Rtishchev) and daisyUI (MIT, © Pouya Saadeghi)
export function Stars({ value, className = "size-6" }: { value: number; className?: string }) {
  const half = Math.round(value * 2) / 2;
  const row = (look: string) => [1, 2, 3, 4, 5].map((star) => <Star key={star} strokeWidth={1.5} className={cn("shrink-0", look, className)} />);
  return (
    <span role="img" aria-label={half + " of 5 stars"} className="relative inline-flex">
      {row("text-muted-foreground")}
      <span className="absolute inset-y-0 left-0 flex overflow-hidden" style={{ width: half * 20 + "%" }}>{row("fill-field-1")}</span>
    </span>
  );
}

const WORDS = ["Poor", "Fair", "Good", "Very good", "Superb"];
export function StarInput({ question, value, onChange, error }: { question: string; value: number; onChange: (value: number) => void; error?: string }) {
  const [over, setOver] = useState(0), name = useId(), shown = over || value;
  return (
    <fieldset>
      <legend className="mb-2 text-2xl font-bold">{question}</legend>
      <div className="flex flex-wrap items-center gap-x-5 text-2xl">
        <div className="-ml-1.5 flex" onPointerLeave={() => setOver(0)}>
          {WORDS.map((word, index) => (
            <label key={word} className="relative p-1.5" onMouseEnter={() => setOver(index + 1)}>
              <Star strokeWidth={1.5} className={cn("size-11", index < shown ? "fill-field-1" : "text-muted-foreground")} />
              <input type="radio" name={name} aria-label={index + 1 + ", " + word} checked={value === index + 1} onChange={() => onChange(index + 1)} className="absolute inset-0 cursor-pointer appearance-none" />
            </label>
          ))}
        </div>
        <span aria-hidden>{WORDS[shown - 1] ?? "Pick a star"}</span>
      </div>
      {error && !value && <p role="alert" className="mt-2 flex gap-2 font-semibold"><CircleAlert />{error}</p>}
    </fieldset>
  );
}`,
};
