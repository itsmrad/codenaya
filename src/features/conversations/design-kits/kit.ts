import type { StyleTheme } from "../design-style";

/** `dark` may be missing where the kit keeps one look. */
export type KitTheme = Pick<StyleTheme, "light" | "fields"> & Partial<Pick<StyleTheme, "dark">> & {
  /** The fields on a dim page, where pale ones would glare. */
  dimFields?: readonly string[];
  /** Set by `paletteFrom` alone, as is `first`. Nothing deep or glaring anywhere, the sidebar included. */
  soft?: true;
  /** The mode it opens in, whatever the kit or the device says. */
  first?: "light" | "dark";
};

/** One design as code to build from. Each kit is one file next to this one. */
export type DesignKit = {
  /** What it looks like, for the model and the log. */
  look: string;
  /** Words with which a user asks for this look. */
  asked?: RegExp;
  /** Words of the apps it suits; the kit with the most hits is taken. */
  subject: RegExp;
  /** Fits a public website. Only these are picked for a website or landing page; "only" is never picked for an app. */
  site?: true | "only";
  /** Finished drawings, each a whole file, for a subject small models draw badly. The first whose `feast` the user asks for goes with the code; the last has none and fits any. */
  drawings?: { feast?: RegExp; code: string }[];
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
  const [dark, setDark] = useState<boolean>();
  useEffect(() => { const mode = localStorage.getItem("theme") ?? first; setDark(mode === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : mode === "dark"); }, [first]);
  useEffect(() => { if (dark === undefined) return; document.documentElement.classList.toggle("dark", dark); localStorage.setItem("theme", dark ? "dark" : "light"); }, [dark]);
  const Icon = dark ? Sun : Moon;
  return <button aria-label={dark ? "Switch to light" : "Switch to dark"} onClick={() => setDark(!dark)} className="grid size-11 place-items-center rounded-full hover:bg-secondary"><Icon className="size-5" /></button>;
}`;

/** For the sites: on a phone the name and one button stay; a long name takes two lines. */
export const SITE_HEADER = `// src/components/site-header.tsx: on phones the links stand in the footer only, and a long name takes two lines
export function SiteHeader({ name, links, action }: { name: string; links: { href: string; label: string }[]; action?: { href: string; label: string } }) {
  return (
    <header className="mx-auto flex w-full max-w-[1360px] items-center gap-7 px-5 py-5 whitespace-nowrap md:px-11">
      <a href="#" className="mr-auto flex min-h-11 min-w-0 items-center text-xl leading-tight font-bold tracking-tight text-balance whitespace-normal md:text-2xl">{name}</a>
      <nav aria-label="Main" className="hidden gap-7 font-medium md:flex">{links.map(({ href, label }) => <a key={href} href={href} className="flex min-h-11 items-center underline-offset-4 hover:underline">{label}</a>)}</nav>
      {action && <a href={action.href} className="inline-flex h-11 items-center gap-2 rounded-[calc(var(--radius)*2)] bg-primary px-5 font-semibold text-primary-foreground">{action.label}</a>}
    </header>
  );
}`;

/** Sidebar that folds to icons and stays that way; for the kits with one. */
export const SIDEBAR = `// src/components/sidebar.tsx
export function Sidebar({ name, items }: { name: string; items: { to: string; label: string; icon: LucideIcon }[] }) {
  const [open, setOpen] = useState(true);
  useEffect(() => setOpen(localStorage.getItem("sidebar") !== "closed"), []);
  const toggle = () => { localStorage.setItem("sidebar", open ? "closed" : "open"); setOpen(!open); };
  return (
    <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col gap-1 bg-sidebar p-4 text-sidebar-foreground md:flex", open ? "w-60" : "w-20")}>
      <span className="mb-5 flex min-h-11 items-center px-3.5 text-xl leading-tight font-semibold tracking-tight">{open ? name : name[0]}</span>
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
