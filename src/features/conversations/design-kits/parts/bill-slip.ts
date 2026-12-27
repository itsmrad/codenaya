import type { Part } from "./part";

export const billSlip: Part = {
  needs: /\b(?:receipts?|invoices?|invoicing|(?:split(?:ting)?|share|sharing) (?:the |a |our )?bills?|bill split(?:ter|ting))\b/i,
  from: "Bevel dc3ffb7, MIT, © the Bevel authors; Open Props v1.6.0, MIT, © Adam Argyle",
  code: `// src/components/bill-slip.tsx: price of one, tax in percent; when: day it was paid or is due
// Adapted from Bevel, Open Props (MIT, © the Bevel authors, Adam Argyle)
type Line = { name: string; count: number; price: number };
export function BillSlip({ title, note, lines, tax, currency, paid, when }: { title: string; note: string; lines: Line[]; tax: number; currency: string; paid: boolean; when: string }) {
  const money = (value: number) => value.toLocaleString(undefined, { style: "currency", currency });
  const sum = lines.reduce((all, line) => all + line.count * line.price, 0), added = Math.round(sum * tax) / 100;
  const row = (name: string, value: number) => (
    <div key={name} className="flex items-baseline gap-2 py-2 text-lg">
      <dt>{name}</dt>
      <span className="min-w-4 flex-1 border-b-2 border-dotted border-muted-foreground" />
      <dd className="font-semibold tabular-nums">{money(value)}</dd>
    </div>
  );
  return (
    <section className="rounded-3xl bg-field-1 p-4 md:p-10">
      <div className="mx-auto max-w-lg bg-card p-6 md:p-10">
        <h2 className="text-3xl font-semibold">{title}</h2>
        <p className="mb-6 text-muted-foreground">{note}</p>
        {!lines.length && <p>Nothing on this bill yet.</p>}
        <dl>
          {lines.map(({ name, count, price }) => row(\`\${count} × \${name}\`, count * price))}
          {row(\`Tax \${tax} %\`, added)}
        </dl>
        <p className="mt-6 border-t-4 border-double border-foreground pt-6 text-lg">{paid ? "Total" : \`To pay by \${when}\`}</p>
        <p className="text-[clamp(1.75rem,8vw,3rem)] font-semibold">{money(sum + added)}</p>
        {paid && <p className="mt-4 inline-block -rotate-6 border-4 border-double border-current bg-primary px-4 py-2 text-2xl text-primary-foreground">Paid {when}</p>}
      </div>
      <svg className="mx-auto -mt-px block h-4 w-full max-w-lg fill-card" aria-hidden><pattern id="torn" width="32" height="16" patternUnits="userSpaceOnUse"><path d="M0 0h32L16 16z" /></pattern><rect width="100%" height="16" fill="url(#torn)" /></svg>
    </section>
  );
}`,
};
