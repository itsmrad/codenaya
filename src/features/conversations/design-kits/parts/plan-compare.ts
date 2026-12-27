import type { Part } from "./part";

export const planCompare: Part = {
  needs: /\b(?:pricing (?:table|page|plans?|tiers?|section)|compar(?:e|ison|ing) (?:of )?(?:the |our |their |your )?(?:plans?|packages|options|tiers|memberships|products)|(?:plan|package|product|feature|membership) comparisons?|(?:subscription|membership|price|service) (?:plans|tiers|packages|levels))\b/i,
  from: "AstroWind 14e1a69, MIT, © onWidget; Tailark blocks 8139698, MIT, © Irung; HyperUI bd3c26a, MIT, © Mark Mead",
  code: `// src/components/plan-compare.tsx: groups = [{ name: "Space", rows: [{ name: "Desks", values: ["1", true] }] }], a value per plan; best = index of the plan to stand out
// Adapted from AstroWind (MIT, © onWidget), Tailark (MIT, © Irung), HyperUI (MIT, © Mark Mead)
type Plan = { name: string; price: string; per: string };
export function PlanCompare({ plans, best, groups, action, onPick }: { plans: Plan[]; best: number; groups: { name: string; rows: { name: string; values: (string | boolean)[] }[] }[]; action: string; onPick: (plan: Plan) => void }) {
  const [shown, setShown] = useState(best); // A phone shows one plan, picked above the table.
  const column = (i: number) => cn("px-3 py-4 text-center", i === best && "bg-primary text-primary-foreground", i !== shown && "max-md:hidden");
  return (
    <>
      <div className="mb-6 flex gap-1 md:hidden">{plans.map(({ name }, i) => <button key={name} aria-pressed={i === shown} onClick={() => setShown(i)} className={cn("h-12 flex-1 rounded-xl font-semibold", i === shown && "bg-foreground text-background")}>{name}</button>)}</div>
      <table className="w-full table-fixed text-lg">
        <thead><tr><td />{plans.map((plan, i) => (
          <th key={plan.name} scope="col" className={cn(column(i), "rounded-t-2xl pt-8 font-normal")}>
            {plan.name}<b className="block text-4xl md:text-5xl">{plan.price}</b>{plan.per}
            <button onClick={() => onPick(plan)} aria-label={action + " " + plan.name} className={cn("mt-5 h-12 w-full rounded-xl font-semibold", i === best ? "bg-background text-foreground" : "bg-primary px-3 text-primary-foreground")}>{action}</button>
          </th>
        ))}</tr></thead>
        {groups.map(({ name, rows }) => (
          <tbody key={name}>
            <tr><th scope="rowgroup" className="pt-10 pb-3 text-left text-2xl">{name}</th>{plans.map((plan, i) => <td key={plan.name} className={column(i)} />)}</tr>
            {rows.map((row) => (
              <tr key={row.name} className="border-t border-border">
                <th scope="row" className="text-left font-normal">{row.name}</th>
                {row.values.map((value, i) => <td key={i} className={column(i)}>{value === true ? <Check aria-label="Included" className="mx-auto" /> : value || <Minus aria-label="Not included" className="mx-auto opacity-50" />}</td>)}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </>
  );
}`,
};
