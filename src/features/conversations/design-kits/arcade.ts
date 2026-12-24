import type { DesignKit } from "./kit";

export const arcade: DesignKit = {
  look: "arcade: near-black ground, chunky pixel headlines, own pixel drawings, progress as a track your figure walks, stepped corners",
  asked: /\b(?:pixel(?:ated| art)?|arcade|8-?bit|retro gam(?:e|ing)|gamif(?:y|ied|ication))\b/gi,
  subject: /\b(?:games?|quests?|levels?|points|streaks?|rewards?|badges?|quiz(?:zes)?|trivia|leaderboards?|challenges?|flashcards?|kids?|learn(?:ing)?|xp)\b/gi,
  theme: {
    fits: "games, streaks, rewards",
    light: ["#F6F5EC", "#FFFFFF", "#14150F", "#5C5E50", "#14150F", "#C9F23C"],
    dark: ["#0B0C0A", "#171915", "#F5F7EE", "#A9AE9E", "#C9F23C", "#0B0C0A"],
    fields: ["#FFD21A", "#FF7A59", "#5CC8FF", "#7DDB6A"],
  },
  firstMode: "dark",
  fonts: { heading: ["Jersey 10", [400]], text: ["Onest", [400, 500, 600, 700]] },
  radius: "0rem",
  rules: [
    "Page: top bar, max-w-[1240px] px-5 md:px-11. The h1 is in the pixel face at clamp(58px,8.4vw,120px), leading-[0.86], and counts what is left (\"2 quests to go\"). Pixel face for headings and numbers only, from 28px up; all reading text in Onest.",
    "Every filled box has stepped corners (the steps class), never a radius, border or shadow. Movement goes in steps(), not smooth.",
    "The track is the signature: the figure stands where the points are, what lies behind it is collected, the goal waits at the end.",
    "Draw one 8 by 8 glyph per item, figure and trophy in one file, in the four field colours and white. Invent your own figures; never copy one from a known game.",
    "Vary: the figure and its road (a snail to a flag, a diver to a chest, a rocket to a moon), the glyphs, and which field colour leads.",
  ],
  sample: "a snail with daily quests",
  code: `// theme file
// @utility steps { clip-path: polygon(8px 0, calc(100% - 8px) 0, calc(100% - 8px) 8px, 100% 8px, 100% calc(100% - 8px), calc(100% - 8px) calc(100% - 8px), calc(100% - 8px) 100%, 8px 100%, 8px calc(100% - 8px), 0 calc(100% - 8px), 0 8px, 8px 8px); }

// src/components/pixel.tsx: one letter per pixel, "." is empty
const INK: Record<string, string> = { y: "#FFD21A", r: "#FF7A59", b: "#5CC8FF", g: "#7DDB6A", w: "#FFFFFF", k: "#0B0C0A" };
const GLYPHS = {
  snail: ["..rrr...", ".rryrr..", ".ryryr.g", ".rryrr.g", "..rrr.gg", "gggggggg", ".ggggggg", "........"],
  flag: ["wyyyy...", "wyyyyyy.", "wyyyyy..", "wyyy....", "w.......", "w.......", "w.......", "www....."],
  book: ["........", "bbb.bbb.", "bwwbwwb.", "bwwbwwb.", "bwwbwwb.", "bbbbbbb.", "...b....", "........"],
  drop: ["...b....", "...b....", "..bbb...", ".bbbbb..", ".bwbbb..", ".bwbbb..", "..bbb...", "........"],
  shoe: ["........", ".rr.....", ".rrr....", ".rrrrr..", ".rrrrrr.", ".wwwwww.", "........", "........"],
  cup: ["yyyyyyyy", "y.yyyy.y", "y.yyyy.y", ".yyyyyy.", "...yy...", "...yy...", "..yyyy..", "........"],
};
export type GlyphName = keyof typeof GLYPHS;
export function Pixel({ name, className }: { name: GlyphName; className?: string }) {
  return (
    <svg viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden="true" className={className}>
      {GLYPHS[name].flatMap((row, y) => [...row].map((letter, x) => letter === "." ? null : <rect key={x + "-" + y} x={x} y={y} width="1.02" height="1.02" fill={INK[letter]} />))}
    </svg>
  );
}

// src/components/track.tsx
export function Track({ points, total, level }: { points: number; total: number; level: number }) {
  const at = total ? (points / total) * 86 : 0;
  return (
    <section className="steps my-9 bg-card p-7" aria-label={points + " of " + total + " points"}>
      <div className="relative h-16">
        {Array.from({ length: 20 }, (_, index) => index * 4.5 + 3).filter((x) => x > at + 5).map((x, index) => (
          <span key={x} aria-hidden className={cn("absolute top-1/2 -translate-1/2", index % 5 === 4 ? "size-5 bg-field-1" : "size-2.5 bg-muted-foreground/60")} style={{ left: x + "%" }} />
        ))}
        <div className="absolute inset-0 transition-transform duration-700 ease-[steps(9)]" style={{ transform: "translateX(" + at + "%)" }}><Pixel name="snail" className="size-16" /></div>
        <Pixel name="flag" className="absolute top-0 right-0 size-16" />
      </div>
      <div className="mt-3 flex justify-between font-medium text-muted-foreground"><span>Level {level}</span><span><b className="text-foreground">{points}</b> of {total} points</span></div>
    </section>
  );
}

// src/components/quest-list.tsx
export function QuestList({ quests, onToggle, onAdd }: { quests: { id: string; name: string; glyph: GlyphName; points: number; done: boolean }[]; onToggle: (id: string) => void; onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <section>
      <h2 className="mb-3 font-display text-[38px] leading-none">Today's quests</h2>
      {quests.map(({ id, name: quest, glyph, points, done }) => (
        <button key={id} aria-pressed={done} onClick={() => onToggle(id)} className="mb-2 flex w-full items-center gap-4 bg-card px-5 py-4 text-left text-lg font-semibold hover:bg-secondary">
          <Pixel name={glyph} className="size-10 shrink-0" />
          <span className={cn("flex-1", done && "text-muted-foreground line-through")}>{quest}</span>
          <span className="font-display text-[28px] leading-none font-normal">+{points}</span>
          <span aria-hidden className={cn("grid size-8 place-items-center", done ? "bg-primary text-primary-foreground" : "ring-3 ring-muted-foreground/60 ring-inset")}>{done && <Check className="size-5" strokeWidth={4} />}</span>
        </button>
      ))}
      <form className="mt-4 flex gap-2" onSubmit={(event) => { event.preventDefault(); if (name.trim()) onAdd(name.trim()); setName(""); }}>
        <input value={name} onChange={(event) => setName(event.target.value)} aria-label="New quest" placeholder="Call grandma" className="h-14 min-w-0 flex-1 border-b-3 border-muted-foreground/60 bg-transparent placeholder:text-muted-foreground" />
        <Button className="steps h-14 rounded-none px-6 text-base">Add quest</Button>
      </form>
    </section>
  );
}`,
};
