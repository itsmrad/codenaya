import type { Part } from "./part";

export const sortTable: Part = {
  needs: /\b(?:sort(?:able|ed|ing)? (?:tables?|lists?|columns?|by (?:column|date|name|price|amount|status))|(?:data|sortable|searchable|filterable|admin|inventory|stock) ?(?:tables?|grids?)|bulk (?:actions?|edit|delete|select)|tables? (?:with (?:sort(?:ing)?|search|filters?|columns|bulk)|of (?:orders?|customers?|users?|products?|invoices?|members?|patients?|students?))|(?:inventory|stock|user|order|customer|member|supplier) (?:list|management|tracker)|crm)\b/i,
  inKits: ["clean-table"],
  from: "MOJ Frontend 13.1.0, MIT, © 2019 Ministry of Justice",
  code: `// src/components/sort-table.tsx: columns are the keys of a row, the first names it. Rows have an id, raw numbers and ISO dates; show writes them for people
// Adapted from MOJ Frontend (MIT, © Ministry of Justice)
type Row = Record<string, any>;
export function SortTable({ rows, columns, show, action, onAction }: { rows: Row[]; columns: string[]; show: (column: string, row: Row) => React.ReactNode; action: string; onAction: (ids: string[]) => void }) {
  const [search, setSearch] = useState(""), [picked, setPicked] = useState<string[]>([]), [{ by, up }, setSort] = useState({ by: columns[0], up: 1 });
  const shown = rows.filter((row) => Object.values(row).join(" ").toLowerCase().includes(search.toLowerCase())).sort((a, b) => (a[by] > b[by] ? up : -up));
  const chosen = shown.map(({ id }) => id).filter((id) => picked.includes(id));
  return (
    <div>
      <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search" placeholder="Search" className="h-14 w-full rounded-2xl border border-input bg-card px-5 text-lg" />
      <p role="status" className="py-5 text-lg">{shown.length ? shown.length + " of " + rows.length + ", sorted by " + by : "Nothing found"}</p>
      <table hidden={!shown.length} className="w-full max-md:[&_:is(thead,tbody)]:block">
        <thead className="top-0 bg-foreground text-background md:sticky">
          <tr className="max-md:flex max-md:flex-wrap">
            <td />
            {columns.map((name) => (
              <th key={name} aria-sort={name !== by ? "none" : up > 0 ? "ascending" : "descending"}>
                <button onClick={() => setSort({ by: name, up: name === by ? -up : 1 })} className="flex h-12 items-center gap-1 px-3">{name}<ArrowUp className={cn("size-5", name !== by ? "opacity-30" : up < 0 && "rotate-180")} /></button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={row.id} className="border-b border-border bg-card has-checked:bg-field-1 has-checked:text-field-foreground max-md:mt-4 max-md:block max-md:p-4">
              <td className="p-4 max-md:float-right max-md:p-2"><input type="checkbox" aria-label={"Choose " + row[columns[0]]} checked={picked.includes(row.id)} onChange={({ target }) => setPicked(target.checked ? [...picked, row.id] : picked.filter((id) => id !== row.id))} className="block size-6 accent-foreground" /></td>
              {columns.map((name) => <td key={name} data-name={name} className="p-3 text-lg tabular-nums nth-2:text-xl nth-2:font-semibold max-md:flex max-md:p-1 max-md:before:w-28 max-md:before:content-[attr(data-name)] max-md:nth-2:before:hidden">{show(name, row)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {chosen.length > 0 && <p className="sticky bottom-4 mt-4 flex items-center justify-between rounded-2xl bg-foreground p-3 pl-6 text-lg text-background">{chosen.length} chosen<button onClick={() => { onAction(chosen); setPicked([]); }} className="h-12 rounded-xl bg-background px-6 text-foreground">{action}</button></p>}
    </div>
  );
}`,
};
