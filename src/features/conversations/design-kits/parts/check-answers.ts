import type { Part } from "./part";

export const checkAnswers: Part = {
  needs: /\b(?:(?:application|registration|intake|claims?|enquiry|inquiry|referral|enrol(?:l)?ment|admission) forms?|check (?:your|all|the|my) answers|multi-?(?:step|page) forms?|forms? (?:validation|with (?:errors?|validation|a review))|apply online|online applications?)\b/i,
  from: "GOV.UK Frontend 6.6.0, MIT, © Crown Copyright (Government Digital Service)",
  code: `// src/components/check-answers.tsx: a form, then its answers to check. An error says what to do: "Enter your name"
// Adapted from GOV.UK Frontend (MIT, © Crown Copyright)
type Field = { id: string; label: string; error: string; type?: string; required?: boolean };
type Answers = Record<string, string>;
export function CheckAnswers({ fields, onSend }: { fields: Field[]; onSend: (answers: Answers) => void }) {
  const [now, go] = useState({ check: false, focus: "", bad: [] as Field[], answers: {} as Answers });
  const { check, bad, answers } = now;
  useEffect(() => document.getElementById(now.focus)?.focus(), [now]);
  return (
    <form noValidate className="grid gap-8" onSubmit={(event) => {
      event.preventDefault();
      if (check) return onSend(answers);
      const form = event.currentTarget, bad = fields.filter(({ id }) => form.querySelector("#" + id + ":invalid"));
      go({ check: !bad[0], focus: "top", bad, answers: Object.fromEntries(new FormData(form)) as Answers });
    }}>
      {(check || bad[0]) && <div id="top" tabIndex={-1} className={cn(bad[0] && "bg-field-2 p-6 text-field-foreground")}>
        <h2 className="font-display text-4xl font-semibold">{check ? "Check your answers" : "To put right: " + bad.length}</h2>
        {bad.map(({ id, error }) => <a key={id} href={"#" + id} className="block pt-4 underline">{error}</a>)}
      </div>}
      {fields.map(({ label, error, ...input }) => check ? (
        <dl key={input.id} className="border-b border-border">
          <dt className="flex items-center justify-between">{label}<button type="button" aria-label={"Change " + label} onClick={() => go({ ...now, check: false, focus: input.id })} className="h-11 pl-4 underline">Change</button></dt>
          <dd className="pb-4 text-2xl font-semibold">{answers[input.id] || "Not given"}</dd>
        </dl>
      ) : (
        <label key={input.id} className="grid gap-2 text-lg font-semibold">
          {label}
          {bad.some(({ id }) => id === input.id) && <span className="bg-field-2 px-4 py-2 text-field-foreground">{error}</span>}
          <input required {...input} name={input.id} defaultValue={answers[input.id]} className="h-14 scroll-mt-32 rounded-xl border border-input bg-card px-4" />
        </label>
      ))}
      <button className="h-14 rounded-full bg-primary text-lg font-semibold text-primary-foreground">{check ? "Send" : "Go on"}</button>
    </form>
  );
}`,
};
