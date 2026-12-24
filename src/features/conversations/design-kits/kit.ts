import type { StyleTheme } from "../design-style";

/** `dark` may be missing where the kit keeps one look. */
export type KitTheme = Pick<StyleTheme, "light" | "fields"> & Partial<Pick<StyleTheme, "dark">>;

/** One design as code to build from. Each kit is one file next to this one. */
export type DesignKit = {
  /** What it looks like, for the model and the log. */
  look: string;
  /** Words with which a user asks for this look. */
  asked?: RegExp;
  /** Words of the apps it suits; the kit with the most hits is taken. */
  subject: RegExp;
  /** Two or three, with the same number of fields; the project's id picks one. */
  themes: KitTheme[];
  /** "one": a site that keeps its light tokens and has no switch. Left out: light and dark, as the system says. */
  modes?: "one" | "dark first";
  /** Google Fonts name and weights: headings, then text when it is another face. */
  fonts: { heading: [string, number[]]; text?: [string, number[]] };
  /** The --radius token. */
  radius: string;
  /** Sizes, spacing and how to vary it: one rule per line. */
  rules: string[];
  /** What the example is about. `names` are its words in the code: an app off this `topic` must not hold them (see design-check). */
  sample: { about: string; topic: RegExp; names: string[] };
  /** TSX of the parts that carry the look; no backticks, so it reads as is. No drawings: a DRAW HERE comment says what to draw, since small models hand on any picture they see. */
  code: string;
};

/** One icon button; a kit with a single look goes without. */
export const THEME_SWITCH = `// src/components/theme-switch.tsx: in the header, the only switch
export function ThemeSwitch({ first }: { first: "light" | "dark" | "system" }) {
  const [dark, setDark] = useState(() => (localStorage.getItem("theme") ?? (first === "system" && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : first)) === "dark");
  useEffect(() => { document.documentElement.classList.toggle("dark", dark); localStorage.setItem("theme", dark ? "dark" : "light"); }, [dark]);
  const Icon = dark ? Sun : Moon;
  return <button aria-label={dark ? "Switch to light" : "Switch to dark"} onClick={() => setDark(!dark)} className="grid size-11 place-items-center rounded-full hover:bg-secondary"><Icon className="size-5" /></button>;
}`;

/** Sidebar that folds to icons and stays that way; for the kits with one. */
export const SIDEBAR = `// src/components/sidebar.tsx
export function Sidebar({ name, items }: { name: string; items: { to: string; label: string; icon: LucideIcon }[] }) {
  const [open, setOpen] = useState(() => localStorage.getItem("sidebar") !== "closed");
  const toggle = () => { localStorage.setItem("sidebar", open ? "closed" : "open"); setOpen(!open); };
  return (
    <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col gap-1 bg-sidebar p-4 text-sidebar-foreground md:flex", open ? "w-60" : "w-20")}>
      <span className="mb-5 flex h-11 items-center px-3.5 text-xl font-semibold tracking-tight whitespace-nowrap">{open ? name : name[0]}</span>
      {items.map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} title={label} className={({ isActive }) => cn("flex h-11 items-center gap-3 rounded-xl px-3.5 font-medium", isActive ? "bg-sidebar-primary text-sidebar-primary-foreground" : "hover:bg-sidebar-accent")}>
          <Icon className="size-5 shrink-0" /><span className={open ? "" : "sr-only"}>{label}</span>
        </NavLink>
      ))}
      <button onClick={toggle} aria-expanded={open} className="mt-auto flex h-11 items-center gap-3 rounded-xl px-3.5 font-medium hover:bg-sidebar-accent">
        <PanelLeft className="size-5 shrink-0" /><span className={open ? "" : "sr-only"}>{open ? "Collapse" : "Expand"}</span>
      </button>
    </aside>
  );
}`;
