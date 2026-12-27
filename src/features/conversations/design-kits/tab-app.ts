import type { DesignKit } from "./kit";

export const tabApp: DesignKit = {
  look: "tab app: a phone app with a very large title, cards with a drawing in the colour and shape of its kind, one big add button, a bottom bar with a pill round the active icon, a sheet that slides up; on a computer a slim rail",
  asked: /\b(?:material (?:design|you|3)|(?:android|ios|iphone|mobile|phone)(?:[- ](?:first|style|like))? (?:app|look|design|style|ui)|native app|(?:feels?|looks?) like (?:an? )?(?:real |native )?(?:app|phone)|app (?:like )?(?:on|for) (?:my|the|a) phone|bottom (?:bar|tabs?|nav(?:igation)?|sheet)|tab bar|floating (?:action )?button)\b/gi,
  subject: /\b(?:house ?plants?|plant (?:care|watering)|water(?:ing)? (?:my |the )?plants|pantry|larder|fridge|leftovers|spice rack|bird ?watching|packing list)\b/gi,
  themes: [
    { light: ["#FBE9EC", "#FFF8F9", "#2B1219", "#6E4E57", "#A01D45", "#FFFFFF"], dark: ["#1F1216", "#2F1D23", "#FBE8EC", "#D0AFB8", "#FFB1C1", "#3B0A1B"], fields: ["#FFB0BE", "#FFD063", "#B5D99C"] },
    { light: ["#FBEFCB", "#FFFBEF", "#261C05", "#665635", "#7A4600", "#FFFFFF"], dark: ["#1B160B", "#2B2414", "#FBF0D3", "#CDBD94", "#FFCB5C", "#2E1D00"], fields: ["#FFC53D", "#F7A58D", "#A9D0E4"] },
    { light: ["#ECEFEE", "#FFFFFF", "#17201F", "#52605E", "#A83422", "#FFFFFF"], dark: ["#141918", "#212827", "#EAF0EF", "#AAB8B5", "#FFB4A2", "#3E0B02"], fields: ["#FFA68F", "#F2D264", "#A3CBE8"] },
  ],
  fonts: { heading: ["Parkinsans", [500, 600, 700]], text: ["Figtree", [400, 500, 600, 700]] },
  radius: "1.75rem",
  rules: [
    "The title of the open tab is the largest thing.",
    "Each kind has one field colour and one shape, everywhere.",
    "3 to 5 tabs, each a real page. A card opens its ThingPage: over all on phones, beside the 440px list on a computer.",
    "Vary: the shapes, the round button, what stands on the page of a thing.",
  ],
  sample: { about: "plants on a windowsill", topic: /\b(?:plants?|watering|windowsill)/i, names: [] },
  code: `// src/components/app-frame.tsx
export function AppFrame({ name, tabs, tab, title, add, onTab, onAdd, children }: { name: string; tabs: { id: string; label: string; icon: LucideIcon }[]; tab: string; title: string; add: string; onTab: (id: string) => void; onAdd: () => void; children: ReactNode }) {
  const [down, setDown] = useState(false);
  useEffect(() => {
    const look = () => setDown(scrollY > 70);
    addEventListener("scroll", look);
    return () => removeEventListener("scroll", look);
  }, []);
  return (
    <div className="lg:pl-28">
      <header className={cn("sticky top-0 z-10 flex min-h-16 items-center justify-between px-5 lg:px-9", down && "bg-background")}>
        <b className="text-xl leading-tight">{name}</b><ThemeSwitch first="system" />
      </header>
      <main className="px-5 pb-48 lg:px-9 lg:pb-8">
        <h1 className="pb-6 wrap-break-word font-display text-[clamp(48px,4.8vw,76px)] leading-[0.95] font-semibold tracking-tighter">{title}</h1>
        {children}
      </main>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-10 flex justify-around bg-card pt-3 pb-4 lg:inset-y-0 lg:right-auto lg:w-28 lg:flex-col lg:justify-start lg:gap-5">
        <button onClick={onAdd} title={add} className="absolute right-4 bottom-full mb-4 flex h-16 items-center gap-3 rounded-[28px] bg-primary px-5 text-lg font-semibold text-primary-foreground shadow-lg lg:static lg:mx-auto lg:mt-3"><Plus className="size-6" /><span className={cn("lg:sr-only", down && "sr-only")}>{add}</span></button>
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => { onTab(id); scrollTo(0, 0); }} aria-current={id === tab && "page"} className="group grid min-w-16 justify-items-center gap-1 text-[15px] font-semibold text-muted-foreground aria-[current=page]:text-foreground">
            <span className="grid h-9 w-16 place-items-center rounded-full group-hover:bg-secondary group-aria-[current=page]:bg-field-1 group-aria-[current=page]:text-field-foreground"><Icon className="size-6" /></span>{label}
          </button>
        ))}
      </nav>
    </div>
  );
}

// src/components/kinds.tsx
// What is drawn on a field is dark in both modes.
export const KINDS = ["rounded-full bg-field-1", "rounded-[24%] rounded-t-[50%] bg-field-2", "rounded-full rounded-tr-none bg-field-3"]
  .map((kind) => kind + " text-field-foreground [--foreground:var(--field-foreground)] [--primary:oklch(from_var(--ring)_0.38_c_h)]");
export function KindChips({ all, kinds, picked, onPick }: { all?: string; kinds: string[]; picked: number; onPick: (kind: number) => void }) {
  return (
    <div role="group" aria-label="Kind" className="-mx-5 flex gap-2 overflow-x-auto px-5 py-1 [scrollbar-width:none]">
      {[all, ...kinds].map((label, index) => label && (
        <button key={label} type="button" aria-pressed={picked === index - 1} onClick={() => onPick(index - 1)} className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-secondary px-4 font-semibold aria-pressed:bg-foreground aria-pressed:text-background">
          {index > 0 && <i aria-hidden className={cn("size-5", KINDS[index - 1])} />}{label}
        </button>
      ))}
    </div>
  );
}

// src/components/thing.tsx
// DRAW HERE, as drawing: the thing in a 100 by 100 svg, large and flat, in fill-primary, fill-field-foreground and the other kinds' fields
type Thing = { id: string; name: string; text: string; kind: number; done: boolean; drawing: ReactNode };
export function ThingCard({ thing: { id, name, text, kind, done, drawing }, open, action, onOpen, onDone }: { thing: Thing; open: boolean; action: string; onOpen: () => void; onDone: () => void }) {
  return (
    <li className={cn("flex items-center gap-2 rounded-[28px] bg-card p-3 pr-4", open && "lg:ring-3 lg:ring-foreground")}>
      <button id={id} onClick={onOpen} aria-current={open} className="flex min-w-0 flex-1 items-center gap-4 rounded-[28px] text-left">
        <span aria-hidden className={cn("size-[76px] shrink-0 overflow-hidden p-2", KINDS[kind])}>{drawing}</span>
        <span className="min-w-0"><b className="block text-xl leading-tight">{name}</b><span className="mt-1 block leading-snug text-muted-foreground">{text}</span></span>
      </button>
      <button onClick={onDone} aria-pressed={done} aria-label={action + ": " + name} className="group grid size-12 shrink-0 place-items-center rounded-full border-2 border-input hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"><Check className="invisible size-6 group-aria-pressed:visible" /></button>
    </li>
  );
}
export function ThingPage({ thing: { name, kind, drawing }, open, onBack, children }: { thing: Thing; open: boolean; onBack: () => void; children: ReactNode }) {
  return (
    <article className={cn("flex flex-col overflow-y-auto bg-card max-lg:fixed max-lg:inset-0 max-lg:z-20 lg:sticky lg:top-20 lg:h-[calc(100dvh-12rem)] lg:rounded-[28px]", !open && "max-lg:hidden")}>
      <div style={{ borderRadius: 0 }} className={cn("grid min-h-72 flex-1 place-items-center", KINDS[kind])}><div aria-hidden className="size-[min(38dvh,400px)]">{drawing}</div></div>
      {open && <button autoFocus onClick={onBack} aria-label="Back" className="absolute top-4 left-4 grid size-12 place-items-center rounded-full bg-card lg:hidden"><ArrowLeft className="size-6" /></button>}
      <div className="p-6 text-lg lg:p-9"><h2 className="mb-3 font-display text-[clamp(34px,3.2vw,48px)] leading-none font-semibold tracking-tight">{name}</h2>{children}</div>
    </article>
  );
}

// src/components/add-sheet.tsx
export function AddSheet({ title, kinds, open, onClose, onAdd }: { title: string; kinds: string[]; open: boolean; onClose: () => void; onAdd: (name: string, kind: number) => void }) {
  const sheet = useRef<HTMLDialogElement>(null), [name, setName] = useState(""), [kind, setKind] = useState(0);
  useEffect(() => { setName(""); if (open) sheet.current?.showModal(); else sheet.current?.close(); }, [open]);
  return (
    <dialog ref={sheet} aria-label={title} onClose={onClose} onClick={(event) => { if (event.target === sheet.current) onClose(); }} className="mx-0 mt-auto mb-0 w-full max-w-none rounded-t-[28px] bg-card text-foreground backdrop:bg-field-foreground/50 motion-safe:open:animate-in motion-safe:open:slide-in-from-bottom lg:m-auto lg:max-w-lg lg:rounded-[28px]">
      <form onSubmit={(event) => { event.preventDefault(); onAdd(name.trim(), kind); onClose(); }} className="grid gap-6 p-6 text-lg font-semibold">
        <h2 className="font-display text-3xl">{title}</h2>
        <label className="grid gap-2">Name<input value={name} onChange={(event) => setName(event.target.value)} required pattern=".*[^ ].*" className="h-14 rounded-2xl border-2 border-input px-4" /></label>
        <KindChips kinds={kinds} picked={kind} onPick={setKind} />
        <div className="flex gap-2"><button className="h-14 flex-1 rounded-full bg-primary px-7 text-primary-foreground">{title}</button><button type="button" onClick={onClose} className="h-14 rounded-full px-6">Cancel</button></div>
      </form>
    </dialog>
  );
}`,
};
