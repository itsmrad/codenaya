import { SIDEBAR, type DesignKit } from "./kit";

export const cleanTable: DesignKit = {
  look: "clean table: a quiet stone frame with a folding sidebar, one large white sheet, a headline that says what is waiting, one good table with states in coloured words",
  asked: /\b(?:clean|proper|tidy|data-?heavy|spreadsheet-?like)\b/gi,
  subject: /\b(?:orders?|inventory|stock|warehouse|shipping|shipments?|suppliers?|invoices?|crm|leads?|pipeline|records?|tables?|admin|back ?office|applicants?|tickets?|issues?|logs?|users?)\b/gi,
  themes: [
    { light: ["#F2F1EC", "#FFFFFF", "#191A17", "#62635B", "#191A17", "#FFFFFF"], dark: ["#121311", "#1D1E1B", "#F2F2EC", "#A8A99F", "#F2F2EC", "#191A17"], fields: ["#FFD75E", "#FF9C82", "#BFE3F2", "#CDEBB4"] },
    { light: ["#F5EFE8", "#FFFFFF", "#201A15", "#695E54", "#A63D12", "#FFFFFF"], dark: ["#15110E", "#221C18", "#F7EFE7", "#B6A99C", "#FF9A6B", "#1E0E05"], fields: ["#FFD75E", "#FF9C82", "#BFE3F2", "#CDEBB4"] },
  ],
  fonts: { heading: ["Instrument Sans", [400, 500, 600, 700]] },
  radius: "0.75rem",
  rules: [
    "The sheet is bg-card rounded-[22px] with 12px of ground around it, px-10 py-8 inside; the sidebar stands on the ground (set --sidebar to the ground colour here). No other boxes.",
    "The h1 is 40px font-semibold and says how many wait and until when. Tabs with counts are pills under it, search at their right.",
    "Rows are 60-66px with a name and a quiet second line; 40-44px and one line for developers, operators and lists over fifty. Numbers right-aligned, tabular.",
    "A state is a word on its own field colour, the same everywhere. Ticked rows bring up one bar at the bottom with what can be done to them.",
    "Vary: a detail panel at the right, groups by day, or a small bar in the amount column. Keep one table per page.",
  ],
  sample: { about: "a shop's orders", topic: /\b(?:order|shop|shipping|warehouse)/i, names: ["To pack", "Mark as packed"] },
  code: `${SIDEBAR}

// src/components/order-table.tsx: on phones the state stands under the name
const STATES = { "To pack": "bg-field-1", Late: "bg-field-2", "On its way": "bg-field-3", Delivered: "bg-field-4" };
const State = ({ state, className }: { state: keyof typeof STATES; className?: string }) => <span className={cn("rounded-lg px-3 py-1 text-[15px] font-semibold whitespace-nowrap text-field-foreground", STATES[state], className)}>{state}</span>;
type Order = { id: string; name: string; detail: string; state: keyof typeof STATES; due: string; total: string };
export function OrderTable({ orders, onPacked }: { orders: Order[]; onPacked: (ids: string[]) => void }) {
  const [tab, setTab] = useState<string>("All"), [search, setSearch] = useState(""), [ticked, setTicked] = useState<string[]>([]);
  const shown = orders.filter((order) => (tab === "All" || order.state === tab) && (order.name + order.detail).toLowerCase().includes(search.toLowerCase()));
  return (
    <>
      <div className="mt-8 mb-3 flex flex-wrap items-center gap-1.5">
        {["All", ...Object.keys(STATES)].map((name) => (
          <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)} className="h-10 rounded-full px-4 font-medium whitespace-nowrap text-muted-foreground hover:bg-secondary aria-pressed:bg-foreground aria-pressed:text-background">
            {name} {name === "All" ? orders.length : orders.filter(({ state }) => state === name).length}
          </button>
        ))}
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search orders" placeholder="Search" className="h-11 rounded-xl border border-input bg-secondary px-4 placeholder:text-muted-foreground max-md:w-full md:ml-auto md:w-64" />
      </div>
      <table className="w-full text-left">
        <thead className="text-[15px] text-muted-foreground"><tr><th className="w-10 py-3"><span className="sr-only">Pick</span></th><th className="font-medium max-md:pl-3">Customer</th><th className="font-medium max-md:hidden">State</th><th className="font-medium max-md:hidden">Due</th><th className="text-right font-medium">Total</th></tr></thead>
        <tbody>
          {shown.map(({ id, name, detail, state, due, total }) => (
            <tr key={id} className="h-16 border-t border-border hover:bg-secondary/50">
              <td><input type="checkbox" aria-label={"Pick " + name} checked={ticked.includes(id)} onChange={() => setTicked(ticked.includes(id) ? ticked.filter((other) => other !== id) : [...ticked, id])} className="block size-5 accent-primary" /></td>
              <td className="max-md:w-full max-md:max-w-0 max-md:px-3 max-md:py-3"><b className="block truncate font-semibold">{name}</b><span className="block truncate text-sm text-muted-foreground">{detail}</span><State state={state} className="mt-2 inline-block md:hidden" /></td>
              <td className="max-md:hidden"><State state={state} /></td>
              <td className="max-md:hidden">{due}</td><td className="text-right tabular-nums">{total}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!shown.length && <p className="border-t border-border py-10 text-lg">No order matches. <button className="font-semibold underline underline-offset-4" onClick={() => { setTab("All"); setSearch(""); }}>Show all</button></p>}
      {ticked.length > 0 && (
        <div role="status" className="fixed inset-x-4 bottom-6 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-foreground py-2.5 pr-2.5 pl-6 font-semibold text-background">
          <span className="mr-auto">{ticked.length} picked</span>
          <button className="h-11 rounded-xl bg-background px-5 whitespace-nowrap text-foreground" onClick={() => { onPacked(ticked); setTicked([]); }}>Mark as packed</button>
        </div>
      )}
    </>
  );
}`,
};
