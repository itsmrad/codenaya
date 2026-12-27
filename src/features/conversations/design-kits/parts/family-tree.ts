import type { Part } from "./part";

export const familyTree: Part = {
  needs: /\b(?:family ?(?:trees?|history|charts?)|genealog(?:y|ical)|ancestors?|ancestry|pedigrees?|lineage|org(?:ani[sz]ation(?:al)?)?[- ]?(?:charts?|trees?|structure)|organigrams?|(?:team|company|reporting) (?:structure|hierarchy|tree)|reporting lines?|who reports to whom|tree diagrams?)\b/i,
  from: "CSS Layout ecf92df, MIT, © 2019 phuocng",
  code: `// src/components/family-tree.tsx: a node is one person, a couple or a department, with its children under it
// Adapted from CSS Layout (MIT, © phuocng)
type Node = { people: { name: string; line: string }[]; children?: Node[] };
const LEVELS = ["bg-primary text-primary-foreground", "bg-field-1 text-field-foreground", "bg-field-3 text-field-foreground"];
function Branch({ node: { people, children = [] }, level }: { node: Node; level: number }) {
  const [open, setOpen] = useState(true);
  return (
    <li className={cn("relative flex flex-col px-2 md:items-center", level > 0 && "pt-8 before:absolute before:top-0 before:left-22 before:h-8 before:w-0.5 before:bg-foreground after:absolute after:inset-x-0 after:top-0 after:h-0.5 after:bg-foreground first:after:left-22 last:after:right-auto last:after:w-22 only:after:hidden md:before:left-1/2 md:first:after:left-1/2 md:last:after:w-1/2")}>
      <div className={cn("flex w-max rounded-2xl border border-border bg-card", LEVELS[level])}>
        {people.map(({ name, line }) => <p key={name} className="w-40 p-4 pb-6 text-center"><b className="block text-xl leading-tight font-semibold">{name}</b>{line}</p>)}
      </div>
      {children.length > 0 && <button aria-expanded={open} aria-label={"Under " + people[0].name} onClick={() => setOpen(!open)} className="z-10 -mt-4 size-11 rounded-full bg-foreground text-lg font-semibold text-background max-md:ml-14.5">{open ? <Minus className="mx-auto" /> : "+" + children.length}</button>}
      {open && children.length > 0 && <ul className="relative -mx-2 flex pt-6 before:absolute before:top-0 before:left-22 before:h-6 before:w-0.5 before:bg-foreground md:before:left-1/2">{children.map((child) => <Branch key={child.people[0].name} node={child} level={level + 1} />)}</ul>}
    </li>
  );
}
export function FamilyTree({ label, root }: { label: string; root: Node }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (innerWidth > 767) box.current!.scrollLeft = (box.current!.scrollWidth - box.current!.clientWidth) / 2; }, []);
  return (
    <div ref={box} role="region" aria-label={label} tabIndex={0} className="overflow-x-auto py-6 contain-inline-size">
      <ul className="flex w-max md:mx-auto"><Branch node={root} level={0} /></ul>
    </div>
  );
}`,
};
