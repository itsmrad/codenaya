import type { Part } from "./part";

export const timeSlots: Part = {
  needs: /\b(?:time ?slots?|appointments?|book(?:ing)? (?:an? )?(?:time|slot|court|haircut|lesson|check-?up)|(?:free|available|open|taken|bookable) (?:times|slots|hours))\b/i,
  inKits: ["booking-board"],
  from: "Ariakit 0.4.46, MIT, © Ariakit FZ-LLC; Kibo UI 1.1.5, MIT, © shadcnblocks",
  code: `// src/components/time-slots.tsx: days = [{ date: "2027-01-12", times: ["09:30", "10:00"], taken: ["10:00"] }]
// Adapted from Ariakit (MIT, © Ariakit FZ-LLC), Kibo UI (MIT, © shadcnblocks)
const Choice = (radio: React.ComponentProps<"input">) => (
  <label className={cn("relative grid min-h-18 min-w-18 place-content-center py-2 text-center", radio.checked ? "rounded-xl bg-primary px-2 text-primary-foreground" : radio.disabled ? "text-muted-foreground" : "rounded-xl border border-border bg-card")}>
    <input type="radio" className="absolute size-full appearance-none rounded-[inherit]" {...radio} />
    {radio.title}<b className="text-2xl">{radio.value}</b>
    {radio.disabled && <>taken<svg aria-hidden className="absolute size-full opacity-20"><path transform="skewX(-45)" d="M0 0h999" stroke="currentColor" strokeWidth="400" strokeDasharray="3 8" /></svg></>}
  </label>
);
const say = (date: string, how: object) => new Date(date + "T12:00").toLocaleDateString("en", how);
export function TimeSlots({ days, onBook }: { days: { date: string; times: string[]; taken: string[] }[]; onBook: (date: string, time: string) => void }) {
  const [date, setDate] = useState(""), [time, setTime] = useState("");
  const free = days.filter((d) => d.taken.length < d.times.length), day = free.find((d) => d.date === date) ?? free[0];
  return (
    <div className="grid gap-6">
      <div role="radiogroup" aria-label="Day" className="-m-3 flex gap-3 overflow-x-auto p-3">
        {days.map((d) => <Choice key={d.date} name="day" title={say(d.date, { weekday: "short" })} value={+d.date.slice(8)} checked={d === day} disabled={!free.includes(d)} onChange={() => { setDate(d.date); setTime(""); }} />)}
      </div>
      <h2 className="text-3xl font-semibold md:text-5xl">{day ? say(day.date, { weekday: "long", month: "long", day: "numeric" }) : "Every time is taken"}</h2>
      <div role="radiogroup" aria-label="Time" className="grid grid-cols-3 gap-3 md:grid-cols-5">
        {day?.times.map((t) => <Choice key={t} name="time" value={t} checked={t === time} disabled={day.taken.includes(t)} onChange={() => setTime(t)} />)}
      </div>
      {time && <button onClick={() => onBook(day.date, time)} className="h-14 rounded-xl bg-primary text-xl font-semibold text-primary-foreground">Book {time}</button>}
    </div>
  );
}`,
};
