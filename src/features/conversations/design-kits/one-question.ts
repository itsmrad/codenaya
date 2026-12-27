import type { DesignKit } from "./kit";

export const oneQuestion: DesignKit = {
  look: "one question fills the screen: huge words on a flat ground that changes with each step, answers as tall drawn cards standing on the line of steps, the chosen one rises",
  asked: /\b(?:(?:one|a single) (?:big |huge )?question (?:at a time|per|a|on (?:each|every|a|the))|question by question|one (?:thing|step|field) at a time|typeform|tally form|step[- ]by[- ]step (?:form|questions?|questionnaire)|(?:sign[- ]?up|form|questions) in steps|(?:multi|several)[- ]?steps? form|conversational form|(?:fun|friendly|playful|not (?:a )?boring) (?:form|survey|questionnaire)|(?:which|what)(?: \w+){1,3} (?:am i|are you|suits (?:you|me)|fits (?:you|me)))\b/gi,
  subject: /\b(?:quiz(?:zes)?|(?:personality|knowledge|eligibility) tests?|surveys?|questionnaires?|onboarding(?! (?:tracker|checklist|dashboard|portal|emails?))|(?:cost|price|quote|savings?|mortgage|loan|moving|carbon|calorie|tip) (?:calculator|estimator|finder)|calculators?|(?:application|intake|feedback|enquiry|referral|sign[- ]?up|registration|contact) forms?|(?:grant|job|membership|school) applications?|product finder)\b/gi,
  site: true,
  themes: [
    { light: ["#FFFFFF", "#FFFFFF", "#1B1512", "#5E534D", "#A3123A", "#FFFFFF"], fields: ["#FFC93A", "#FF9DB2", "#92CDF4", "#A9D77F"] },
    { light: ["#F3F5F1", "#FFFFFF", "#161B1C", "#4C5657", "#8C2B12", "#FFFFFF"], fields: ["#8FD0C6", "#FFB277", "#F5D36B", "#B5C9F2"] },
    { light: ["#FFF3EE", "#FFFFFF", "#2A1016", "#6B4A50", "#7B1230", "#FFFFFF"], fields: ["#FF8F70", "#FFD45C", "#F7B4C8", "#BFD98A"] },
  ],
  modes: "one",
  fonts: { heading: ["Calistoga", [400]], text: ["Figtree", [500, 600, 700, 800]] },
  radius: "1.25rem",
  rules: [
    "No start page: the header says what one gets and how long it takes. 4 to 8 questions of 3 to 9 words.",
    "2 to 5 answers of 1 to 3 words, each with its own drawing, standing on the line without a gap.",
    "The page keeps step, answers and done in localStorage. Step questions.length is the summary; then the result, worked out from them.",
    "Vary: what the cards show, the result (a match, a sum, a score).",
  ],
  sample: { about: "a music school's quiz", topic: /\b(?:music|instruments?)/i, names: [] },
  code: `// src/lib/questions.ts: answers are option ids, or the one thing typed; short is one word
export type Question = { id: string; short: string; title: string; help?: string; optional?: boolean; many?: boolean; options?: { id: string; label: string; note: string; drawing: ReactNode }[]; number?: boolean; unit?: string };
export type Answers = Record<string, string[]>;
type Flow = { questions: Question[]; answers: Answers; onStep: (step: number) => void };
const GROUNDS = ["bg-field-1", "bg-field-2", "bg-field-3", "bg-field-4"], WIDE = "mx-auto w-full max-w-[1360px] px-5 md:px-11";

// src/components/question-screen.tsx: number keys choose, Enter goes on
// Adapted from shadcn/ui 4.24.1 (MIT, © 2023 shadcn)
export function QuestionScreen({ name, line, questions, step, answers, onAnswer, onStep }: Flow & { name: string; line: string; step: number; onAnswer: (id: string, value: string[]) => void }) {
  const { id, title, help, options, many, number, unit } = questions[step], given = answers[id] ?? [];
  const [empty, setEmpty] = useState(false), form = useRef<HTMLFormElement>(null);
  const next = () => onStep([...questions.keys()].find((index) => index > step && !answers[questions[index].id]?.length) ?? questions.length);
  const choose = (value: string) => onAnswer(id, !many ? [value] : given.includes(value) ? given.filter((other) => other !== value) : [...given, value]);
  useEffect(() => {
    setEmpty(false);
    scrollTo(0, 0);
    const boxes = [...form.current!.querySelectorAll("input")];
    if (step) (boxes.find(({ checked }) => checked) ?? boxes[0]).focus();
    const onKey = ({ key }: KeyboardEvent) => { const box = options && boxes[Number(key) - 1]; box?.focus(); box?.click(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);
  const card = "overflow-hidden rounded-2xl bg-card text-foreground outline-offset-4 outline-field-foreground has-focus-visible:outline-4 md:rounded-b-none", pill = "h-13 rounded-full border-2 border-field-foreground px-7";
  return (
    <form ref={form} onSubmit={(event) => { event.preventDefault(); if (given.length) next(); else setEmpty(true); }} className={cn("flex min-h-dvh flex-col text-field-foreground", GROUNDS[step % 4])}>
      <header className={cn(WIDE, "flex justify-between py-5 text-lg")}><b>{name}</b><span className="max-md:hidden">{line}</span></header>
      <div className={cn(WIDE, "grid items-end gap-x-10 gap-y-3 pt-3 pb-8 md:grid-cols-[1fr_280px] md:pb-12")}>
        <h1 id="question" className="max-w-[17ch] font-display text-[clamp(38px,6.8vw,100px)] leading-none text-balance">{title}</h1>
        <p role="status" className="text-xl font-semibold">{empty ? "Answer this one, or skip it." : help}</p>
      </div>
      <div role="group" aria-labelledby="question" className={cn(WIDE, "grid flex-1 auto-cols-fr content-start gap-3 pb-6 md:grid-flow-col md:content-stretch md:gap-5 md:pb-0")}>
        {options?.map(({ id: value, label, note, drawing }, index) => (
          <label key={value} className={cn("group relative flex motion-safe:transition md:min-h-72 md:translate-y-8 md:flex-col md:hover:translate-y-4 md:has-checked:translate-y-0", card)}>
            <input type={many ? "checkbox" : "radio"} name={id} checked={given.includes(value)} onChange={() => choose(value)} className="absolute size-full cursor-pointer opacity-0" />
            <span className="grid w-24 place-items-center p-3 md:h-0 md:w-full md:grow md:grid-rows-1 md:p-7">{drawing /* DRAW HERE: size-full max-h-64, 100 by 100, the answer without its words, 3 or 4 flat fills */}</span>
            <span className="flex-1 px-4 py-5 group-has-checked:bg-primary group-has-checked:text-primary-foreground md:flex-none md:px-6 md:pb-12"><b className="block font-display text-2xl font-normal md:text-3xl">{label}</b>{note}</span>
            <b aria-hidden className="absolute top-4 left-4 grid size-9 place-items-center rounded-full border-2 border-foreground text-lg max-md:hidden">{index + 1}</b>
          </label>
        )) ?? (
          <label className={cn("flex items-end gap-5 px-5 py-6 md:px-10", card)}>
            <input inputMode={number ? "decimal" : "text"} value={given[0] ?? ""} onChange={(event) => onAnswer(id, [event.target.value].filter(Boolean))} aria-labelledby="question" className="w-full min-w-0 bg-transparent font-display text-[clamp(56px,14vw,200px)] leading-none outline-none" /><span className="text-2xl font-semibold md:text-4xl">{unit}</span>
          </label>
        )}
      </div>
      <footer className="sticky bottom-0 z-10 bg-inherit pb-4">
        <ol className={cn(WIDE, "flex gap-1.5 overflow-x-clip")}>
          {questions.map(({ id, short }, index) => <li key={id} className="flex-1"><button type="button" aria-label={short} aria-current={index === step} disabled={index > step && !answers[id]} onClick={() => onStep(index)} className={cn("min-h-11 w-full border-t-8 border-field-foreground text-left font-semibold", index > step && "border-field-foreground/25")}><span className={index === step ? "" : "max-md:hidden"}>{short}</span></button></li>)}
        </ol>
        <div className={cn(WIDE, "flex gap-3 pt-1 text-lg font-bold")}>
          {step > 0 && <button type="button" onClick={() => onStep(step - 1)} className={pill}>Back</button>}
          <button type="button" onClick={next} className="ml-auto h-13 px-3 underline">Skip</button>
          <button className={cn("bg-primary text-primary-foreground", pill)}>Next</button>
        </div>
      </footer>
    </form>
  );
}

// src/components/summary.tsx: a box that takes the focus names what is missing
// Adapted from GOV.UK Frontend 6.6.0 (MIT, © Crown Copyright)
export function Summary({ title, action, questions, answers, onStep, onSend }: Flow & { title: string; action: string; onSend: () => void }) {
  const [tries, setTries] = useState(0);
  const missing = questions.filter(({ id, optional }) => !optional && !answers[id]?.length);
  return (
    <main className="grid min-h-dvh md:grid-cols-[5fr_7fr]">
      <div className="flex flex-col items-start justify-between gap-8 px-5 py-10 md:sticky md:top-0 md:h-dvh md:p-11">
        <h1 className="font-display text-[clamp(48px,7.6vw,112px)] leading-none text-balance">{title}</h1>
        {tries > 0 && missing.length > 0 && <div ref={(box) => box?.focus()} tabIndex={-1} role="alert" className="rounded-2xl border-4 border-destructive p-5 text-lg"><b>Still open</b>{missing.map((open) => <button key={open.id} onClick={() => onStep(questions.indexOf(open))} className="block min-h-11 text-left underline">{open.title}</button>)}</div>}
        <button onClick={() => (missing.length ? setTries(tries + 1) : onSend())} className="h-14 rounded-full bg-primary px-8 text-xl font-bold text-primary-foreground">{action}</button>
      </div>
      <dl className="grid auto-rows-fr text-field-foreground">
        {questions.map(({ id, short, title, options, unit }, index) => {
          const given = answers[id]?.length ? answers[id] : ["Not answered"], chosen = options?.filter((option) => given.includes(option.id)) ?? [];
          return <div key={id} className={cn("grid grid-cols-[64px_1fr_auto] items-center gap-4 p-5 md:grid-cols-[112px_1fr_auto] md:gap-8 md:px-11", GROUNDS[index % 4])}>
            <span aria-hidden className="grid aspect-square place-items-center rounded-2xl bg-card p-2.5 font-display text-4xl text-foreground">{chosen[0]?.drawing ?? index + 1}</span>
            <div><dt className="text-lg">{title}</dt><dd className="font-display text-[28px] leading-tight md:text-[42px]">{chosen.map(({ label }) => label).join(", ") || given[0]} {answers[id]?.[0] && unit}</dd></div>
            <button onClick={() => onStep(index)} aria-label={"Change " + short} className="min-h-11 text-lg font-bold underline">Change</button>
          </div>;
        })}
      </dl>
    </main>
  );
}

// src/components/result.tsx: title is the answer itself
export function Result({ title, children, drawing }: Record<"title" | "children" | "drawing", ReactNode>) {
  return (
    <main className="grid min-h-dvh bg-field-1 text-field-foreground md:grid-cols-2">
      <div className="flex flex-col justify-center gap-7 px-5 py-12 text-xl md:px-11"><h1 className="font-display text-[clamp(56px,8vw,124px)] leading-none">{title}</h1>{children /* why, two facts, a button, start again */}</div>
      <div className="min-h-80 max-md:row-start-1">{drawing /* DRAW HERE: the result, fills this half on bg-field-3 */}</div>
    </main>
  );
}`,
};
