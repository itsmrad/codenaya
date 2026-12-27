import type { Part } from "./part";

export const orderTrack: Part = {
  needs: /\b(?:(?:order|delivery|parcel|package|shipment|shipping|courier|application|repair) (?:track(?:ing|er)?|status|progress|stages?|timeline)|track(?:ing)? (?:my |your |an |the |their )?(?:orders?|deliver(?:y|ies)|parcels?|packages?|shipments?|applications?|repairs?)|where(?:'s| is) my (?:order|parcel|package))\b/i,
  from: "Orbit 27.7.0, MIT, © Kiwi.com; React Aria Components 1.23.0, Apache-2.0, © Adobe, changed; Ariakit 0.4.46, MIT, © Ariakit FZ-LLC",
  code: `// src/components/order-track.tsx: stages = [{ name: "Packed", time: "Mon 16:40", icon: Package }], at = the stage now, stages.length when all are done
// Adapted from Orbit (MIT, © Kiwi.com), Ariakit (MIT, © Ariakit FZ-LLC), React Aria (Apache-2.0, © Adobe, changed)
export function OrderTrack({ stages, at, late }: { stages: { name: string; time: string; icon: LucideIcon }[]; at: number; late?: string }) {
  const now = stages[Math.min(at, stages.length - 1)];
  return (
    <section className="@container">
      <p className="text-lg text-muted-foreground">{now.time}</p>
      <h2 className="text-4xl font-semibold md:text-6xl">{now.name}</h2>
      {late && <p role="status" className="mt-5 flex w-fit items-center gap-3 rounded-xl bg-field-1 px-4 py-3 text-lg font-semibold text-field-foreground"><TriangleAlert className="shrink-0" />{late}</p>}
      <ol className="mt-10 flex flex-col @2xl:flex-row">
        {stages.map(({ name, time, icon: Icon }, i) => {
          const done = i < at, current = i === at;
          return (
            <li key={name} aria-current={current ? "step" : undefined} className="relative flex min-h-28 flex-1 gap-5 last:min-h-0 @2xl:flex-col">
              {i < stages.length - 1 && <span className={cn("absolute top-14 bottom-0 left-6.5 border-l-4 @2xl:top-6.5 @2xl:right-0 @2xl:left-14 @2xl:border-t-4 @2xl:border-l-0", done ? "border-primary" : "border-dashed border-muted-foreground/40")} />}
              <span className={cn("grid size-14 shrink-0 place-content-center rounded-full", done || current ? "bg-primary text-primary-foreground" : "border-2 border-dashed border-muted-foreground/60 text-muted-foreground", current && "outline-4 outline-offset-4 outline-primary")}>
                {done ? <Check aria-label="Done" /> : current && late ? <TriangleAlert aria-label="Late" /> : <Icon />}
              </span>
              <p className={cn("pt-1 text-lg", !done && !current && "text-muted-foreground")}><b className="block font-semibold">{name}</b>{time}</p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}`,
};
