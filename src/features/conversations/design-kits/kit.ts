import type { StyleTheme } from "../design-style";

/** One design as code to build from. Each kit is one file next to this one. */
export type DesignKit = {
  /** What it looks like, for the model and the log. */
  look: string;
  /** Words with which a user asks for this look. */
  asked?: RegExp;
  /** Words of the apps it suits; the kit with the most hits is taken. */
  subject: RegExp;
  theme: StyleTheme;
  /** The mode a new visitor sees first. */
  firstMode?: "dark";
  /** Google Fonts name and weights: headings, then text when it is another face. */
  fonts: { heading: [string, number[]]; text?: [string, number[]] };
  /** The --radius token. */
  radius: string;
  /** Sizes, spacing and how to vary it: one rule per line. */
  rules: string[];
  /** What the example data and drawings are about: no app may end up with them by copying. */
  sample: string;
  /** TSX of the parts that carry the look; no backticks, so it reads as is. */
  code: string;
};

/** Sidebar that folds to icons and stays that way; for the kits with one. */
export const SIDEBAR = `// src/components/sidebar.tsx
export function Sidebar({ name, items }: { name: string; items: { to: string; label: string; icon: LucideIcon }[] }) {
  const [open, setOpen] = useState(() => localStorage.getItem("sidebar") !== "closed");
  const toggle = () => { localStorage.setItem("sidebar", open ? "closed" : "open"); setOpen(!open); };
  return (
    <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col gap-1 bg-sidebar p-4 text-sidebar-foreground md:flex", open ? "w-60" : "w-20")}>
      <div className="mb-5 flex h-11 items-center justify-between pl-3">
        {open && <span className="text-xl font-semibold tracking-tight">{name}</span>}
        <button onClick={toggle} aria-label={open ? "Collapse sidebar" : "Expand sidebar"} aria-expanded={open} className="grid size-11 place-items-center rounded-xl hover:bg-sidebar-accent"><PanelLeft className="size-5" /></button>
      </div>
      {items.map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} title={label} className={({ isActive }) => cn("flex h-11 items-center gap-3 rounded-xl px-3.5 font-medium", isActive ? "bg-sidebar-primary text-sidebar-primary-foreground" : "hover:bg-sidebar-accent")}>
          <Icon className="size-5 shrink-0" /><span className={open ? "" : "sr-only"}>{label}</span>
        </NavLink>
      ))}
    </aside>
  );
}`;
