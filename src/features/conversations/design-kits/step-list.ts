import type { DesignKit } from "./kit";

export const stepList: DesignKit = {
  look: "step list: a compact tool in near-black or white, one sentence that says what is happening now, steps as rows that open, each state as a mark, a word and a time",
  asked: /\b(?:compact|dense|developer[- ]tool)\b/gi,
  subject: /\b(?:deploy(?:s|ments?)?|(?:build|release|data|ci) (?:pipelines?|status|trackers?)|(?:background|cron|build) jobs?|(?:server|uptime|api) (?:monitor(?:ing)?|status|logs?)|(?:error|build) logs?|ci|devops|uptime|incidents?|git|code reviews?|backups?)\b/gi,
  themes: [
    { light: ["#FAFAF8", "#FFFFFF", "#161614", "#5F5D56", "#161614", "#FFFFFF"], dark: ["#0D0D0C", "#141413", "#F3F2ED", "#A09E96", "#F3F2ED", "#161614"], fields: ["#FFB52E", "#7BD99A", "#FF8573"] },
    { light: ["#F9F7F2", "#FFFFFF", "#1C1712", "#645A4E", "#A63D12", "#FFFFFF"], dark: ["#12100D", "#1B1814", "#F6F0E6", "#ADA294", "#FF9A6B", "#1E0E05"], fields: ["#FFD23F", "#A8D8C4", "#FF8573"] },
  ],
  modes: "dark first",
  fonts: { heading: ["Geist", [400, 500, 600, 700]], text: ["Geist", [400, 500, 600]] },
  radius: "0.625rem",
  rules: [
    "Page: a 56px top bar (name, project, search with its shortcut), then grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px]: the current run at the left, the earlier ones at the right behind one hairline. No sidebar, no cards beside the step list.",
    "Text 15px, details 14px. The h1 is 28px font-semibold and a full sentence: what runs, and what it does right now. Under it one plain line on what happens next.",
    "Rows are 44-46px. State is always a mark, a word and a time, in this order and in the same colours everywhere: field-1 running, field-2 done, field-3 failed, dashed ring waiting.",
    "Times, versions, file names and codes in font-mono (Geist Mono, Vite: @fontsource/geist-mono), the rest never.",
    "Vary: what a row opens to (log lines, files with counts, a table), the right column (earlier runs, machines, people).",
  ],
  sample: { about: "a release that runs its tests", topic: /\b(?:release|deploy|build|pipeline|test)/i, names: [] },
  code: `// src/components/state-mark.tsx: the same four states in the whole app
export type State = "running" | "done" | "failed" | "waiting";
export const WORDS: Record<State, string> = { running: "Running", done: "Done", failed: "Failed", waiting: "Waiting" };
export function StateMark({ state }: { state: State }) {
  if (state === "running") return <span aria-hidden className="block size-[18px] shrink-0 rounded-full border-3 border-field-1 border-t-transparent motion-safe:animate-spin" />;
  if (state === "waiting") return <span aria-hidden className="block size-[18px] shrink-0 rounded-full border-2 border-dashed border-muted-foreground" />;
  const Icon = state === "done" ? Check : X;
  return <span aria-hidden className={cn("grid size-[18px] shrink-0 place-items-center rounded-full text-field-foreground", state === "done" ? "bg-field-2" : "bg-field-3")}><Icon className="size-3" strokeWidth={3.5} /></span>;
}

// src/components/run-header.tsx
export function RunHeader({ state, title, next, action, onAction, facts }: { state: State; title: string; next: string; action: string; onAction: () => void; facts: { label: string; value: string }[] }) {
  return (
    <header>
      <div className="flex flex-wrap items-start gap-x-3.5 gap-y-3">
        <span className="mt-2"><StateMark state={state} /></span>
        <div className="min-w-0 flex-1 basis-60"><h1 className="text-[28px] leading-tight font-semibold tracking-[-0.03em] text-balance">{title}</h1><p className="mt-1 text-base text-muted-foreground">{next}</p></div>
        <Button variant="secondary" className="h-10 px-4 max-sm:w-full" onClick={onAction}>{action}</Button>
      </div>
      <dl className="my-4 flex flex-wrap gap-x-8 gap-y-2 border-y border-border py-3">
        {facts.map(({ label, value }) => <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}
      </dl>
    </header>
  );
}

// src/components/step-list.tsx: what runs or failed is open from the start
type Step = { id: string; name: string; state: State; time: string; summary: string; share?: number; lines: { at: string; text: string; bad?: boolean }[] };
export function StepList({ steps }: { steps: Step[] }) {
  const [turned, setTurned] = useState<string[]>([]);
  return (
    <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
      {steps.map(({ id, name, state, time, summary, share, lines }) => {
        const open = turned.includes(id) !== (state === "running" || state === "failed");
        return (
          <li key={id}>
            <button aria-expanded={open} onClick={() => setTurned(open === turned.includes(id) ? turned.filter((other) => other !== id) : [...turned, id])}
              className="grid h-[46px] w-full grid-cols-[18px_minmax(0,1fr)_auto_auto_14px] items-center gap-3 px-3.5 text-left hover:bg-secondary md:grid-cols-[18px_minmax(130px,220px)_76px_minmax(0,1fr)_auto_14px]">
              <StateMark state={state} /><b className="truncate font-semibold">{name}</b><span className="text-sm font-medium">{WORDS[state]}</span>
              <span className="truncate text-muted-foreground max-md:hidden">{summary}</span><span className="font-mono text-sm text-muted-foreground">{time}</span>
              <ChevronRight className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-90")} />
            </button>
            {open && (
              <div className="border-t border-border bg-background px-3.5 py-3">
                {share !== undefined && <div className="mb-3 flex items-center gap-3 font-medium"><span aria-hidden className="h-2 flex-1 overflow-hidden rounded-full bg-secondary"><span className={cn("block h-full rounded-full", state === "failed" ? "bg-field-3" : state === "done" ? "bg-field-2" : "bg-field-1")} style={{ width: share * 100 + "%" }} /></span>{summary}</div>}
                {lines.map(({ at, text, bad }, index) => <p key={index} className="flex gap-4 font-mono text-sm leading-relaxed"><span className="text-muted-foreground">{at}</span><span className={cn("min-w-0 break-words", bad && "rounded bg-field-3 px-1.5 text-field-foreground")}>{text}</span></p>)}
                {!lines.length && share === undefined && <p className="text-muted-foreground">{summary}</p>}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}`,
};
