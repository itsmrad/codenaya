import type { Part } from "./part";

export const seatMap: Part = {
  needs: /\b(?:seat ?(?:maps?|plans?|charts?|picker|selection|selector|booking|reservations?)|seating (?:plans?|charts?|maps?)|(?:pick|choose|select|reserve|book) (?:your |a |the |their )?seats?|cinemas?|movie theat(?:er|re)s?|theat(?:er|re) tickets?|bus tickets?)\b/i,
  from: "jQuery Seat Charts f43f2a1, MIT, © Mateusz Markowski; Orbit 27.7.0, MIT, © Kiwi.com",
  code: `// src/components/seat-map.tsx: rows = [{ name: "A", price: 9, seats: "oox_ooo" }]: o free, x taken, _ aisle, all equally long
// Adapted from jQuery Seat Charts (MIT, © Mateusz Markowski), Orbit (MIT, © Kiwi.com)
const STEPS: Record<string, number[]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
export function SeatMap({ rows, front, money, onBook }: { rows: { name: string; price: number; seats: string }[]; front: string; money: (sum: number) => string; onBook: (ids: string[]) => void }) {
  const [picked, setPicked] = useState<{ id: string; price: number }[]>([]), [at, setAt] = useState("");
  const ids = picked.map((seat) => seat.id), prices = [...new Set(rows.map((row) => row.price))];
  const fill = (price: number) => ["bg-field-1", "bg-field-2", "bg-field-3"][prices.indexOf(price)];
  // Arrow keys go to the next free seat, over aisles and taken ones.
  const move = (event: React.KeyboardEvent) => {
    const step = STEPS[event.key];
    if (!step) return;
    event.preventDefault();
    let [r, c] = at.split("-").map(Number);
    do { r += step[0]; c += step[1]; } while (/[_x]/.test(rows[r]?.seats[c]));
    document.getElementById(r + "-" + c)?.focus();
  };
  return (
    <div className="grid gap-6">
      <div className="overflow-x-auto pb-2"><div className="mx-auto w-max text-center">
        <p className="mb-6 rounded-t-[50%] border-t-6 border-primary pt-3 text-lg">{front}</p>
        <div onKeyDown={move} className="grid auto-cols-[minmax(1rem,auto)] gap-1.5">
          {rows.map(({ name, price, seats }, r) => [...seats].map((seat, c) => {
            const key = r + "-" + c, id = name + seats.slice(0, c + 1).replace(/_/g, "").length, on = ids.includes(id);
            return seat !== "_" && (
              <label key={key} style={{ gridArea: r + 1 + "/" + (c + 1) }} className={cn("relative grid size-11 place-content-center rounded-t-xl rounded-b-sm font-semibold", on ? "bg-foreground text-background" : seat === "o" && "text-field-foreground " + fill(price))}>
                {seat === "x" ? <X aria-label={id + " taken"} className="text-muted-foreground" /> : <input type="checkbox" id={key} aria-label={id + ", " + money(price)} checked={on} tabIndex={!at || at === key ? 0 : -1} onFocus={() => setAt(key)} onChange={() => setPicked(on ? picked.filter((other) => other.id !== id) : [...picked, { id, price }])} className="absolute size-full appearance-none rounded-[inherit]" />}
                {on ? <Check /> : seat === "o" && id}
              </label>
            );
          }))}
        </div>
      </div></div>
      <p className="flex flex-wrap justify-center gap-x-6 gap-y-2">{prices.map((price) => <span key={price} className="flex gap-2"><i className={cn("size-6 rounded-md", fill(price))} />{money(price)}</span>)}<span className="flex gap-1"><X />Taken</span></p>
      <div className="flex min-h-20 items-end justify-between border-t border-border">
        <p aria-live="polite"><b className="block text-4xl">{money(picked.reduce((sum, seat) => sum + seat.price, 0))}</b>{ids.join(", ") || "Choose your seats"}</p>
        {ids[0] && <button onClick={() => onBook(ids)} className="h-14 rounded-xl bg-primary px-8 text-xl font-semibold text-primary-foreground">Book</button>}
      </div>
    </div>
  );
}`,
};
