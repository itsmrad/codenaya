import type { DesignKit } from "./kit";

export const retroDial: DesignKit = {
  look: "retro dial: a warm paper ground, one half-round dial of four thick colour bands with a needle, a wide heavy display face, round buttons",
  asked: /\b(?:retro|seventies|(?:19)?70s)[- ](?:style|look|design|feel|colou?rs|radio|player)\b/gi,
  subject: /\b(?:podcasts?|radio(?![- ]?(?:buttons?|groups?|inputs?))|music|songs?|playlists?|(?<!photo )albums?|mixtapes?|audio ?books?|audio (?:player|guides?|stories)|soundscapes?|timers?|pomodoro|metronome|meditations?)\b/gi,
  themes: [
    { light: ["#F6E6C8", "#FFF4DC", "#3A1A10", "#6E4330", "#8E1F14", "#FFF4DC"], dark: ["#2A120B", "#3D1E13", "#F9E8CB", "#D9B79C", "#FFDDA6", "#2A120B"], fields: ["#F0603A", "#F58B2A", "#F7B32B"] },
    { light: ["#F5CC66", "#FBE09A", "#2B1B0E", "#573D1E", "#7A1F12", "#FFF3D2"], dark: ["#231609", "#372512", "#FBE7B8", "#D0B384", "#F5CC66", "#231609"], fields: ["#F2693F", "#FFF1CF", "#93CBB9"] },
    { light: ["#F6D3CB", "#FFEAE3", "#35121E", "#6C3C49", "#6B1030", "#FFEAE3"], dark: ["#2B0E18", "#421B28", "#FBE1D9", "#DBAEB0", "#FFC9B8", "#2B0E18"], fields: ["#F2674A", "#F79A3B", "#FFD25E"] },
  ],
  fonts: { heading: ["Chango", [400]], text: ["Rethink Sans", [500, 600, 700, 800]] },
  radius: "1.5rem",
  rules: [
    "The dial is the first thing on the screen and at most 860px wide; play and the two jumps sit in its half circle.",
    "Chango only for the app's name, title and list headings, from 18px up. All else is Rethink Sans, 18px.",
    "The needle, the filled bands, the slider, the times and the list always show the same place. A click on a chapter jumps there.",
    "Sound is real: give usePlayer the file's address. Without a file it runs as a clock: right for a timer; for a show, say on the page that it cannot be heard yet.",
    "No cards: lists are rows with 2px lines at the right (350px), under the player on phones. A list of what comes next has the same rows, with a 62px rounded-2xl cover, or a flat field square with one letter, in place of the dot.",
    "Vary: what the dial measures (an episode, a side of a record, minutes of tea), its sections, extra controls such as a sleep timer that works.",
  ],
  sample: { about: "a radio show about far places", topic: /\b(?:radio|podcast)/i, names: [] },
  code: `// src/components/use-player.ts: seconds; plays src, or runs as a clock without one
export function usePlayer(length: number, src?: string) {
  const [at, setAt] = useState(0), [on, setOn] = useState(false), [speed, setSpeed] = useState(1);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    setAt(0);
    if (!src) return;
    const sound = new Audio(src);
    sound.ontimeupdate = () => setAt(sound.currentTime);
    sound.onended = () => setOn(false);
    audio.current = sound;
    return () => { sound.pause(); audio.current = null; };
  }, [src]);
  useEffect(() => {
    const sound = audio.current;
    if (sound) {
      sound.playbackRate = speed;
      if (on) sound.play().catch(() => setOn(false)); else sound.pause();
      return;
    }
    if (!on) return;
    const clock = setInterval(() => setAt((now) => Math.min(length, now + speed / 4)), 250);
    return () => clearInterval(clock);
  }, [on, speed, src, length]);
  useEffect(() => { if (at >= length) setOn(false); }, [at, length]);
  const seek = (to: number) => {
    const next = Math.max(0, Math.min(length, to));
    setAt(next);
    if (audio.current) audio.current.currentTime = next;
  };
  return { at, on, speed, length, seek, toggle: () => { if (!on && at >= length) seek(0); setOn(!on); }, nextSpeed: () => setSpeed({ 1: 1.25, 1.25: 1.5, 1.5: 2 }[speed] ?? 1) };
}
type Player = ReturnType<typeof usePlayer>;
type Chapter = { at: number; name: string; line?: string };
const clockTime = (seconds: number) => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
const currentOf = (chapters: Chapter[], at: number) => chapters.filter((chapter) => chapter.at <= at).length - 1;

// src/components/dial.tsx: for the keyboard there is the slider
const BANDS = [[388, "stroke-primary"], [340, "stroke-field-1"], [292, "stroke-field-2"], [244, "stroke-field-3"]] as const;
const arc = (radius: number) => "M" + -radius + " 0A" + radius + " " + radius + " 0 0 1 " + radius + " 0";
export function Dial({ player: { at, on, length, seek, toggle }, chapters }: { player: Player; chapters: Chapter[] }) {
  const aim = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect(), unit = box.width / 860;
    const x = event.clientX - box.left - 430 * unit, y = Math.min(0, event.clientY - box.top - 415 * unit);
    if (Math.hypot(x, y) > 200 * unit) seek((1 - Math.atan2(-y, x) / Math.PI) * length);
  };
  const jump = "grid size-11 place-items-center rounded-full border-[3px] border-foreground font-bold hover:bg-secondary md:size-[58px] md:text-lg";
  return (
    <div className="relative mx-auto w-full max-w-[860px]">
      <svg viewBox="-430 -415 860 430" aria-hidden className="block w-full cursor-pointer touch-none" onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); aim(event); }} onPointerMove={(event) => { if (event.buttons) aim(event); }}>
        {BANDS.map(([radius, colour]) => (
          <g key={radius} fill="none" strokeWidth="48" className={colour}><path d={arc(radius)} strokeOpacity="0.28" /><path d={arc(radius)} pathLength="1000" strokeDasharray="1000" strokeDashoffset={1000 - (at / length) * 1000} /></g>
        ))}
        {chapters.slice(1).map((chapter) => <path key={chapter.at} d="M-216 0H-414" transform={"rotate(" + (chapter.at / length) * 180 + ")"} strokeWidth="6" className="stroke-background" />)}
        <g transform={"rotate(" + (at / length) * 180 + ")"} className="fill-foreground stroke-foreground"><path d="M-196 0H-412" strokeWidth="9" strokeLinecap="round" /><circle cx="-196" r="15" /></g>
      </svg>
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 md:gap-5">
        <button onClick={() => seek(at - 15)} aria-label="Back 15 seconds" className={jump}>−15</button>
        <button onClick={toggle} aria-label={on ? "Pause" : "Play"} className="grid size-16 place-items-center rounded-full bg-foreground text-background transition-transform hover:scale-105 md:size-[92px]">{on ? <Pause className="size-8 fill-current" /> : <Play className="size-8 translate-x-0.5 fill-current" />}</button>
        <button onClick={() => seek(at + 30)} aria-label="Forward 30 seconds" className={jump}>+30</button>
      </div>
    </div>
  );
}

// src/components/now-playing.tsx: goes under the dial
export function NowPlaying({ title, about, player: { at, length, speed, seek, nextSpeed }, chapters }: { title: string; about: string; player: Player; chapters: Chapter[] }) {
  const line = chapters[currentOf(chapters, at)]?.line;
  return (
    <div className="mt-6 text-center">
      <h1 className="font-display text-[clamp(30px,3.7vw,52px)] leading-[1.08] tracking-[-0.02em] text-balance">{title}</h1>
      <p className="mt-2 text-lg font-semibold text-muted-foreground">{about}</p>
      {line && <p className="mx-auto mt-5 min-h-[62px] max-w-[27em] text-xl leading-snug font-semibold text-balance md:text-[23px]">{line}</p>}
      <div className="mt-5 flex items-center justify-center gap-3 font-semibold tabular-nums">
        <span>{clockTime(at)}</span><input type="range" min={0} max={length} value={at} onChange={(event) => seek(Number(event.target.value))} aria-label="Place" aria-valuetext={clockTime(at)} className="h-8 w-44 min-w-0 accent-primary" /><span>-{clockTime(length - at)}</span>
        <button onClick={nextSpeed} aria-label={"Speed " + speed} className="h-11 rounded-full border-[3px] border-foreground px-4 hover:bg-secondary">{speed}×</button>
      </div>
    </div>
  );
}

// src/components/chapters.tsx
const DOTS = ["border-primary bg-primary", "border-field-1 bg-field-1", "border-field-2 bg-field-2", "border-field-3 bg-field-3"];
export function Chapters({ title, player: { at, seek }, chapters }: { title: string; player: Player; chapters: Chapter[] }) {
  const current = currentOf(chapters, at);
  return (
    <section><h2 className="mb-1.5 font-display text-[23px]">{title}</h2><ul>{chapters.map((chapter, index) => (
      <li key={chapter.at} className="border-b-2 border-border"><button onClick={() => seek(chapter.at)} aria-current={index === current} className="grid w-full grid-cols-[16px_1fr_auto] items-center gap-3 py-3 text-left text-lg leading-tight font-semibold hover:text-primary aria-[current=true]:font-extrabold">
        <i aria-hidden className={cn("size-4 rounded-full border-[3px]", DOTS[index % 4], index > current && "bg-transparent")} />{chapter.name}<span className="text-base text-muted-foreground tabular-nums">{clockTime(chapter.at)}</span>
      </button></li>
    ))}</ul></section>
  );
}`,
};
