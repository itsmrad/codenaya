import type { DesignKit } from "./kit";

export const taskColumns: DesignKit = {
  look: "task columns: a wall of tall painted strips that touch, one full colour for each stage, its name in enormous type over a row of pegs that counts the places, cards below, done work slim",
  asked: /\b(?:kanban|(?:task|project|sprint|production|planning|job) (?:board|wall)|(?:board|cards?|tasks?) (?:with|in) (?:columns|lanes)|(?:columns|lanes) (?:with|of) cards|to[- ]?do,? (?:doing|in progress),? (?:and )?done|swim ?lanes?|(?:drag|move) (?:the )?(?:cards?|tasks?)|scrum board|task columns)\b/gi,
  subject: /\b(?:project (?:management|tracker|planner|planning)|sprints?|backlog|production (?:steps|stages|planning|tracker)|crew (?:planning|planner|tasks)|job tracker|(?:sales|hiring|content|order|editorial) pipeline|who (?:is )?do(?:es|ing) what|work in progress|commission (?:queue|list|board))\b/gi,
  themes: [
    { light: ["#F3F4F0", "#FFFFFF", "#1A1714", "#5B5650", "#7E1331", "#FFFFFF"], dark: ["#161312", "#2A2523", "#F7F1EC", "#C2B7AF", "#FFD23F", "#2A1D00"], fields: ["#F7A9C4", "#FFCF33", "#FF8A66", "#A3CD62"], dimFields: ["#C98AA2", "#CFAA3A", "#CC7A60", "#8AA65C"] },
    { light: ["#EDF2F6", "#FFFFFF", "#10202E", "#4B5B69", "#A11C3C", "#FFFFFF"], dark: ["#0D151C", "#1F2B35", "#EDF4F9", "#AEBECB", "#FFB59E", "#3A0F03"], fields: ["#B9DCF5", "#5DB5EA", "#FFD54A", "#F58F70"], dimFields: ["#8FAEC4", "#5597BD", "#C7A846", "#C4775F"] },
    { light: ["#F5F0EA", "#FFFFFF", "#20180F", "#625546", "#74260F", "#FFFFFF"], dark: ["#17130E", "#2B251D", "#F8F1E7", "#C5B8A6", "#F4B740", "#2B1B00"], fields: ["#E9DDB4", "#F2B02E", "#EE8E8E", "#8FC2A0"], dimFields: ["#B5AA84", "#C09138", "#BC7676", "#749A80"] },
  ],
  fonts: { heading: ["Dela Gothic One", [400]], text: ["Mona Sans", [500, 600, 700]] },
  radius: "1rem",
  rules: [
    "Above the wall one line: name, people as a filter (who), theme switch. Strips go edge to edge, no gaps. 3 to 5 stages, short names.",
    "Heads share one size: 134 in Wall, 200 for a narrow face.",
    "Give the stage where work piles up a limit.",
    "One card in three has a drawing.",
    "Vary: the stages, what a card shows (steps, photo, amount) and opens.",
  ],
  sample: { about: "a workshop with orders in four stages", topic: /\b(?:workshop|orders?)/i, names: [] },
  code: `// src/components/use-board.ts: one list of cards; its order is the order on the wall
type Stage = { id: string; name: string; limit?: number };
type Job = { id: string; stage: string; title: string; text?: string; done?: number; steps?: number; who?: string; due?: string; drawing?: ReactNode };
export function useBoard(stages: Stage[], first: Job[]) {
  const [jobs, setJobs] = useState(first);
  const inside = (stage: string) => jobs.filter((job) => job.stage === stage);
  const isFull = ({ id, limit }: Stage) => inside(id).length >= (limit ?? Infinity);
  // Before another card, else to the end.
  const move = (id: string, to: string, before?: string) => {
    const job = jobs.find((one) => one.id === id), stage = stages.find((one) => one.id === to)!;
    if (!job || id === before || (job.stage !== to && isFull(stage))) return;
    const rest = jobs.filter((one) => one !== job), place = rest.findIndex((one) => one.id === before);
    rest.splice(place < 0 ? rest.length : place, 0, { ...job, stage: to });
    setJobs(rest);
  };
  const add = (title: string, stage: string) => setJobs([{ id: "job" + Date.now(), title, stage }, ...jobs]);
  return { stages, inside, isFull, move, add };
}
type Board = ReturnType<typeof useBoard>;

// src/components/wall.tsx: who shows the cards of one person
const FIELDS = ["bg-field-1", "bg-field-2", "bg-field-3", "bg-field-4"];
export function Wall({ board, who }: { board: Board; who?: string }) {
  const { stages, inside, isFull, move, add } = board, [shown, setShown] = useState(stages[0].id), [over, setOver] = useState("");
  const longest = Math.max(...stages.map(({ name }) => name.length));
  const strips = stages.map((stage, index) => {
    const { id, name, limit } = stage, jobs = inside(id), full = isFull(stage), last = index === stages.length - 1;
    const target = (event: React.DragEvent) => { event.preventDefault(); return (event.target as Element).closest("li")?.id ?? id; };
    return (
      <section key={id} aria-label={name} onDragOver={(event) => setOver(target(event))} onDragLeave={() => setOver("")} onDrop={(event) => { move(event.dataTransfer.getData("text"), id, target(event)); setOver(""); }}
        className={cn("@container min-h-[92dvh] px-5 pt-8 pb-16 text-lg text-field-foreground", FIELDS[index % 4], shown !== id && "max-md:hidden")}>
        <h2 style={{ fontSize: "min(104px," + 134 / longest + "cqw)" }} className="font-display leading-none font-extrabold tracking-[-0.04em] [font-synthesis:none]">{name}</h2>
        <p className="mt-4 flex items-center gap-2 font-semibold">
          {Array.from({ length: Math.min(9, Math.max(limit ?? 0, jobs.length)) }, (_, peg) => <i key={peg} aria-hidden className={cn("h-7 w-3.5 rounded-full border-3 border-field-foreground", peg < jobs.length && "bg-field-foreground")} />)}
          {jobs.length}{limit && " of " + limit}{full && ", full"}
        </p>
        <form onSubmit={(event) => { event.preventDefault(); add(String(new FormData(event.currentTarget).get("title")), id); event.currentTarget.reset(); }} className="mt-4 mb-5 flex border-b-3 border-field-foreground font-semibold">
          <input name="title" required disabled={full} aria-label={"Add to " + name} placeholder={full ? "No free place" : "Add a card"} className="h-12 min-w-0 flex-1 bg-transparent placeholder:text-field-foreground" />
          {!full && <button aria-label="Add" className="grid size-12 place-items-center"><Plus className="size-6" /></button>}
        </form>
        <ul className={cn("grid", last ? "gap-2" : "gap-4")}>{jobs.map((job) => (!who || job.who === who) && <JobCard key={job.id} job={job} board={board} slim={last} over={over === job.id} />)}</ul>
        {(over === id || !jobs.length) && <p className="mt-4 rounded-2xl border-3 border-dashed border-field-foreground py-6 text-center">{full ? "Full: finish one first" : "Drop a card here"}</p>}
      </section>
    );
  });
  return (
    <main className="grid md:auto-cols-[minmax(290px,1fr)] md:grid-flow-col md:overflow-x-auto">
      <div role="group" aria-label="Stage" className="sticky top-0 z-10 flex items-end bg-background md:hidden">
        {stages.map(({ id, name }, index) => <button key={id} aria-pressed={shown === id} onClick={() => setShown(id)} className={cn("flex-1 py-2 text-sm font-semibold text-field-foreground aria-pressed:pt-5", FIELDS[index % 4])}><b className="block font-display text-2xl leading-none">{inside(id).length}</b>{name}</button>)}
      </div>
      {strips}
    </main>
  );
}

// src/components/job-card.tsx: moved by dragging, by the list on its button, or by arrow keys there
export function JobCard({ job, board, slim, over }: { job: Job; board: Board; slim: boolean; over: boolean }) {
  const { id, title, text, done = 0, steps, drawing } = job, { stages, inside, isFull, move } = board;
  const onKey = (event: React.KeyboardEvent) => {
    const at = stages.findIndex((stage) => stage.id === job.stage), place = inside(job.stage).indexOf(job);
    const goals: Record<string, number[]> = { ArrowUp: [at, place - 1], ArrowDown: [at, place + 2], ArrowLeft: [at - 1, place], ArrowRight: [at + 1, place] };
    const [column, row] = goals[event.key] ?? [], to = stages[column]?.id;
    if (!to) return;
    event.preventDefault();
    move(id, to, inside(to)[row]?.id);
    setTimeout(() => document.getElementById("move-" + id)?.focus());
  };
  return (
    <li id={id} draggable onDragStart={(event) => event.dataTransfer.setData("text", id)} className={cn("cursor-grab rounded-2xl bg-card text-foreground", slim ? "py-1.5 pr-1.5 pl-5" : "p-5", over && "ring-4 ring-field-foreground")}>
      {/* DRAW HERE, as drawing: the thing, large and flat, on a field that fills the box */}
      {drawing && !slim && <div aria-hidden className="-mx-3 -mt-3 mb-4 h-44 overflow-hidden rounded-xl">{drawing}</div>}
      <div className={cn("flex gap-2", !slim && "-mt-2 -mr-2")}>
        <b className={cn("flex-1 leading-tight", slim ? "self-center" : "py-2 text-xl")}>{title}</b>
        <label title="Move to" className="relative grid size-11 shrink-0 place-items-center rounded-full focus-within:outline-2 hover:bg-secondary">
          <Move className="size-5" />
          <select id={"move-" + id} aria-label={"Move " + title} value={job.stage} onKeyDown={onKey} onChange={(event) => move(id, event.target.value)} className="absolute inset-0 cursor-pointer opacity-0">
            {stages.map((to) => <option key={to.id} value={to.id} disabled={isFull(to)}>{to.name}</option>)}
          </select>
        </label>
      </div>
      {!slim && <>
        {text && <p className="leading-snug text-muted-foreground">{text}</p>}
        {steps && <div role="img" aria-label={done + " of " + steps + " done"} className="mt-4 flex gap-1">{Array.from({ length: steps }, (_, index) => <i key={index} className={cn("h-3 flex-1 rounded-full border-2 border-primary", index < done && "bg-primary")} />)}</div>}
        <p className="mt-4 flex justify-between font-semibold"><span>{job.who}</span><span>{job.due}</span></p>
      </>}
    </li>
  );
}`,
};
