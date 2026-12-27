import type { Part } from "./part";

export const weekGrid: Part = {
  needs: /\b(?:week(?:ly)? (?:view|grid|planner|calendar|schedule|timetable|plan)|(?:class|lesson|shift|staff|gym|school|course) (?:schedule|timetable|roster|rota|planner)|day (?:view|planner)|timetables?|rosters?|rotas?|time ?blocking|shift plan(?:ner|ning)?)\b/i,
  inKits: ["booking-board", "day-programme"],
  from: "big-calendar d18c9a5, MIT, © Leonardo Ramos",
  code: `// src/components/week-grid.tsx: days = ["2027-01-11"], events = [{ title: "Yoga", date: "2027-01-11", from: "09:30", to: "10:45", colour: 0 }]
// Adapted from big-calendar (MIT, © Leonardo Ramos)
type Block = { title: string; date: string; from: string; to: string; colour: 0 | 1 | 2 };
const hour = (time: string) => +time.slice(0, 2) + +time.slice(3, 5) / 60, rem = (hours: number) => hours * 6 + "rem";
// Blocks that overlap share the width; ends holds when each lane is free again.
const place = (blocks: Block[]) => {
  let ends: number[] = [];
  return blocks.sort((a, b) => hour(a.from) - hour(b.from)).map((block) => {
    const start = hour(block.from), end = hour(block.to);
    if (ends.every((free) => free <= start)) ends = [];
    const lane = [...ends, 0].findIndex((free) => free <= start);
    ends[lane] = end;
    return { block, start, size: end - start, lane, ends };
  });
};
export function WeekGrid({ days, events, first = 8, last = 18, onOpen }: { days: string[]; events: Block[]; first?: number; last?: number; onOpen: (block: Block) => void }) {
  const [now, setNow] = useState(""), [picked, setPicked] = useState("");
  useEffect(() => { const tick = () => setNow(new Date().toLocaleString("sv")); tick(); const timer = setInterval(tick, 60000); return () => clearInterval(timer); }, []);
  const today = now.slice(0, 10), time = hour(now.slice(11)), shown = picked || (days.includes(today) ? today : days[0]);
  return (
    <div>
      <div className="mb-4 flex gap-1 md:pl-14">{days.map((day) => <button key={day} aria-pressed={day === shown} onClick={() => setPicked(day)} className={cn("flex-1 rounded-xl py-2", day === shown && "bg-primary text-primary-foreground")}>{new Date(day + "T12:00").toLocaleDateString("en", { weekday: "short" })}<b className="block text-2xl">{+day.slice(8)}</b></button>)}</div>
      <div className="relative">
        {Array.from({ length: last - first }, (_, i) => <div key={i} className="h-24 border-t border-border pt-1 text-muted-foreground">{first + i}:00</div>)}
        <div className="absolute inset-y-0 right-0 left-14 flex">
          {days.map((day) => (
            <section key={day} aria-label={day} className={cn("relative min-w-0 flex-1 border-l border-border", day !== shown && "max-md:hidden")}>
              {!events.some(({ date }) => date === day) && <p className="p-2 text-muted-foreground">Nothing planned</p>}
              {place(events.filter(({ date }) => date === day)).map(({ block, start, size, lane, ends }) => (
                <button key={start + block.title} onClick={() => onOpen(block)} style={{ top: rem(start - first), height: rem(size), left: (100 / ends.length) * lane + "%", width: 100 / ends.length + "%" }} className={cn("absolute flex flex-col overflow-hidden rounded-lg border-2 border-background p-2 text-left leading-tight hyphens-auto text-field-foreground", ["bg-field-1", "bg-field-2", "bg-field-3"][block.colour])}>
                  <b>{block.title}</b><span className={cn("text-sm", size < 0.75 && "sr-only")}>{block.from} to {block.to}</span>
                </button>
              ))}
              {day === today && time > first && time < last && <hr style={{ top: rem(time - first) }} className="absolute w-full border-t-4 border-foreground" />}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}`,
};
