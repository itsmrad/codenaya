import type { DesignKit } from "./kit";

export const deskWindows: DesignKit = {
  look: "computer desk: the whole screen is a desktop with a drawn wallpaper, folder icons with labels, windows with lined title bars that overlap, are dragged and closed, a bar with the open windows and a clock",
  asked: /\b(?:(?:old|retro|vintage|web|virtual|dreamy|pixel|90s|nineties)[- ](?:computer |pc )?(?:desktops?|windows|operating systems?|os|gui)|(?:like|as) an? (?:old |retro )?(?:computer |pc )?(?:desktop|operating system)|desktop (?:style|look|icons?|metaphor)|operating system (?:style|look|website)|draggable windows?|windows (?:you|that|people|i) can drag|(?:menu|pop-?up) windows|title bars?|task ?bar|vaporwave|90s (?:pc|computer))\b/gi,
  subject: /\b(?:computer museums?|(?:retro|vintage) computers?|personal home ?pages?|game (?:jams?|studios?)|indie games?|lan part(?:y|ies)|internet caf[eé]s?|web ?rings?|shareware|net ?labels?|link collections?)\b/gi,
  site: true,
  themes: [
    { light: ["#9FD0EA", "#FFFBF2", "#14202B", "#3B4A57", "#B0261E", "#FFFFFF"], dark: ["#12263A", "#1C3750", "#F2F6F2", "#B4C7D3", "#FFD35A", "#1B1604"], fields: ["#FFD35A", "#FF9A7B", "#BFE0A2"] },
    { light: ["#F6B6BF", "#FFF8F4", "#2B121A", "#643D48", "#7A1233", "#FFF1EC"], dark: ["#33141F", "#4A2130", "#FFEDE9", "#E0B4BC", "#FFC2C9", "#33141F"], fields: ["#8ED3E3", "#FFE07A", "#FF9C7D"] },
    { light: ["#F3CB52", "#FFFCEF", "#211A08", "#5A4A1B", "#211A08", "#F9DD83"], dark: ["#241E10", "#352C18", "#FCF3D8", "#CDBE95", "#F3CB52", "#241E10"], fields: ["#FF8D66", "#BBDCF3", "#FFF1BF"] },
  ],
  fonts: { heading: ["Jersey 25", [400]], text: ["Atkinson Hyperlegible", [400, 700]] },
  radius: "0.5rem",
  rules: [
    "Two windows are open at the start; the front one has the h1 saying what this is, clamp(50px,6vw,90px) leading-[0.88] in Jersey 25, clamp(36px,4.4vw,64px) leading-none in any other face, two sentences and one button that opens another window.",
    "Windows differ in width (340 to 680) and overlap by a corner, never over text. Below 1024px they are sheets under each other: the front one open, the others only their title.",
    "Every icon opens a real window: a list one can sort, a form that checks itself, a picture. A click in the list opens that thing in a window. Nothing of a known system.",
    "The wallpaper is one large scene of the subject that stands on the lower edge. Heading face for h1 and h2 only.",
    "Vary: the scene, what lies in the folders, the first windows and their places, a small tool in one window.",
  ],
  sample: { about: "a small game studio", topic: /\bgame/i, names: [] },
  code: `// src/components/use-windows.ts: ids of the open windows, the last one is in front
export function useWindows(first: string[]) {
  const [open, setOpen] = useState(first);
  const focus = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());
  const bring = (id: string) => setOpen((all) => (all.at(-1) === id ? all : [...all.filter((other) => other !== id), id]));
  return { open, bring, show: (id: string) => { bring(id); focus(id); }, close: (id: string) => { setOpen((all) => all.filter((other) => other !== id)); focus("icon-" + id); } };
}

// src/components/window.tsx: x and y in percent of the desk, width in pixels
type Win = { id: string; title: string; x: number; y: number; width: number; status?: string; icon?: ReactNode; body: ReactNode };
const STEPS: Record<string, [number, number]> = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };
export function Window({ win, layer, front, onFront, onClose }: { win: Win; layer: number; front: boolean; onFront: () => void; onClose: () => void }) {
  const { id, title, x, y, width, status, body } = win;
  const box = useRef<HTMLElement>(null), from = useRef([0, 0]);
  const [[left, top], setAt] = useState([0, 0]);
  const move = (toLeft: number, toTop: number) => {
    const { offsetLeft, offsetTop, offsetWidth, offsetParent: desk } = box.current!;
    if (desk) setAt([Math.max(-offsetLeft, Math.min(desk.clientWidth - offsetLeft - offsetWidth, toLeft)), Math.max(-offsetTop, Math.min(desk.clientHeight - offsetTop - 60, toTop))]);
  };
  return (
    <section ref={box} id={id} tabIndex={-1} aria-label={title} onPointerDown={onFront} onFocus={onFront} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}
      style={{ left: "min(" + x + "%, calc(100% - " + width + "px))", top: y + "%", width, maxHeight: 98 - y + "%", translate: left + "px " + top + "px", zIndex: layer }}
      className="relative flex scroll-mt-20 flex-col rounded-lg shadow-[7px_7px_0_rgb(0_0_0/0.25)] outline-none max-lg:inset-0! max-lg:max-h-none! max-lg:w-full! max-lg:translate-none! motion-safe:transition-[scale,opacity] motion-safe:starting:scale-95 motion-safe:starting:opacity-0 lg:absolute">
      <div className="flex min-h-0 flex-col rounded-lg border-2 border-foreground bg-card p-[3px]">
        <header className={cn("flex shrink-0 rounded-sm", front ? "bg-primary text-primary-foreground" : "bg-secondary")}>
          <button aria-label={title + ", arrow keys move it"} onClick={onFront} onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); from.current = [event.clientX - left, event.clientY - top]; }}
            onPointerMove={(event) => { if (event.buttons) move(event.clientX - from.current[0], event.clientY - from.current[1]); }}
            onKeyDown={(event) => { const step = STEPS[event.key]; if (step) { event.preventDefault(); move(left + step[0], top + step[1]); } }}
            className="flex h-12 min-w-0 flex-1 items-center gap-3 px-3 text-left lg:h-11 lg:cursor-grab lg:touch-none lg:active:cursor-grabbing">
            <i aria-hidden className="h-3 w-5 shrink-0 border-y-2 border-current" /><b className="truncate text-lg">{title}</b><i aria-hidden className="h-3 min-w-4 flex-1 border-y-2 border-current" />
          </button>
          <button aria-label={"Close " + title} onClick={onClose} className="grid w-12 shrink-0 place-items-center hover:bg-foreground hover:text-background"><X className="size-6" /></button>
        </header>
        <div className={cn("min-h-0 overflow-auto p-5 md:p-7", !front && "max-lg:hidden")}>{body}</div>
        {status && <p className={cn("shrink-0 border-t-2 border-foreground px-4 py-1.5 text-muted-foreground", !front && "max-lg:hidden")}>{status}</p>}
      </div>
    </section>
  );
}

// src/components/desk.tsx: the page; desk is from useWindows, children the wallpaper
const FOLDERS = ["fill-field-1", "fill-field-2", "fill-field-3"];
export function Desk({ name, windows, desk, children }: { name: string; windows: Win[]; desk: ReturnType<typeof useWindows>; children: ReactNode }) {
  const [now, setNow] = useState("");
  useEffect(() => {
    const tick = () => setNow(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    tick();
    const clock = setInterval(tick, 5000);
    return () => clearInterval(clock);
  }, []);
  return (
    <div className="flex min-h-dvh flex-col lg:h-dvh">
      <main className="relative flex-1 max-lg:grid max-lg:content-start max-lg:gap-3 max-lg:p-3 lg:overflow-hidden">
        <div aria-hidden className="pointer-events-none inset-x-0 bottom-0 max-lg:fixed max-lg:h-1/2 lg:absolute lg:top-0">{children /* DRAW HERE: the wallpaper, an svg of 5 to 9 large flat shapes in the field colours, fill-card and fill-field-foreground, sky left empty */}</div>
        <nav aria-label="Desk" className="relative grid grid-cols-4 gap-y-2 lg:absolute lg:top-5 lg:left-4 lg:grid-cols-1">
          {windows.filter(({ icon }) => icon).map(({ id, title, icon }, index) => (
            <button key={id} id={"icon-" + id} onClick={() => desk.show(id)} className="grid justify-items-center gap-1 rounded-lg p-1.5 leading-tight font-bold hover:bg-card lg:w-28">
              <svg viewBox="0 0 64 56" aria-hidden className="size-18"><path d="M3 11h20l6 7h32v34H3z" strokeWidth="3" className={"stroke-foreground " + FOLDERS[index % 3]} /><g transform="translate(17 20) scale(1.25)">{icon /* DRAW HERE: 24 by 24, one to three shapes in fill-field-foreground and fill-card */}</g></svg>
              {title}
            </button>
          ))}
        </nav>
        {windows.filter(({ id }) => desk.open.includes(id)).map((win) => <Window key={win.id} win={win} layer={desk.open.indexOf(win.id) + 1} front={desk.open.at(-1) === win.id} onFront={() => desk.bring(win.id)} onClose={() => desk.close(win.id)} />)}
      </main>
      <footer className="z-20 flex items-center gap-2 border-foreground bg-card px-3 py-1.5 max-lg:sticky max-lg:top-0 max-lg:order-first max-lg:border-b-2 lg:border-t-2">
        <b className="mr-auto min-w-0 text-lg leading-tight lg:mr-4">{name}</b>
        <div className="flex min-w-0 flex-1 gap-2 max-lg:hidden">{windows.filter(({ id }) => desk.open.includes(id)).map(({ id, title }) => <button key={id} aria-pressed={desk.open.at(-1) === id} onClick={() => desk.show(id)} className="h-11 max-w-48 truncate rounded-md bg-secondary px-4 font-bold aria-pressed:bg-primary aria-pressed:text-primary-foreground">{title}</button>)}</div>
        <ThemeSwitch first="system" /><time className="text-lg font-bold whitespace-nowrap">{now}</time>
      </footer>
    </div>
  );
}`,
};
