import type { WorkspaceMode } from "@/features/projects/utils/workspace-mode";

type Bar = readonly [x: number, y: number, width: number, color: string];

const Bars = ({ bars, height = 3 }: { bars: readonly Bar[]; height?: number }) =>
  bars.map(([x, y, width, color]) => (
    <rect key={`${x} ${y}`} x={x} y={y} width={width} height={height} rx={height / 2} className={color} />
  ));

const WORDS = "fill-foreground/25";

/** The chat every layout has on its left: what you asked, the answer, the box. */
const Chat = () => (
  <>
    <rect width="52" height="100" className="fill-well" />
    <rect x="16" y="9" width="30" height="15" rx="4" className="fill-accent" />
    <Bars bars={[[20, 13, 21, "fill-foreground/45"], [20, 18, 13, "fill-foreground/45"]]} height={2.5} />
    <rect x="6" y="32" width="5" height="5" rx="1" className="fill-success" />
    <Bars
      bars={[[14, 33, 30, WORDS], [14, 39, 24, WORDS], [14, 45, 28, WORDS]]}
      height={2.5}
    />
    <rect x="6" y="73" width="40" height="20" rx="4" className="fill-card stroke-foreground/20" strokeWidth="0.75" />
    <Bars bars={[[10, 78, 19, WORDS]]} height={2.5} />
    <rect x="33" y="84" width="10" height="6" rx="2" className="fill-primary" />
    <rect x="52" width="0.75" height="100" className="fill-foreground/15" />
  </>
);

/** An app in its browser frame. */
const Preview = () => (
  <>
    <rect x="60" y="7" width="66" height="8" rx="4" className="fill-secondary" />
    <Bars bars={[[65, 9.75, 26, WORDS]]} height={2.5} />
    <rect x="136" y="7" width="17" height="8" rx="4" className="fill-primary" />
    <svg x="60" y="21" width="93" height="72" viewBox="0 0 93 72">
      <clipPath id="workspace-sketch-page"><rect width="93" height="72" rx="4" /></clipPath>
      <g clipPath="url(#workspace-sketch-page)">
        <rect width="93" height="72" className="fill-scene-haze" />
        <circle cx="68" cy="24" r="8" className="fill-scene-sun" />
        <path d="M0 40C20 27 41 28 58 37S84 41 93 34V72H0Z" className="fill-scene-meadow" />
        <path d="M0 57C26 48 52 61 93 50V72H0Z" className="fill-scene-grass" />
        <Bars bars={[[8, 11, 34, "fill-scene-night"], [8, 18, 22, "fill-scene-night"]]} height={4} />
      </g>
    </svg>
  </>
);

/** The files, and one of them open. */
const Code = () => (
  <>
    <Bars
      bars={[[58, 9, 15, WORDS], [61, 16, 17, WORDS], [61, 23, 13, WORDS], [58, 37, 18, WORDS], [58, 44, 12, WORDS]]}
      height={2.5}
    />
    <rect x="56.5" y="27.5" width="28" height="7" rx="2" className="fill-accent" />
    <Bars bars={[[61, 29.75, 18, "fill-foreground/70"]]} height={2.5} />
    <rect x="88" width="0.75" height="100" className="fill-foreground/15" />
    <Bars
      bars={[
        [95, 9, 11, "fill-brand-text"], [109, 9, 17, "fill-foreground/50"], [129, 9, 14, "fill-success"],
        [95, 16, 11, "fill-brand-text"], [109, 16, 25, "fill-success"],
        [95, 30, 15, "fill-brand-text"], [113, 30, 21, "fill-foreground/50"],
        [100, 37, 9, "fill-brand-text"], [112, 37, 13, "fill-foreground/50"], [128, 37, 7, "fill-warning"],
        [100, 44, 26, "fill-foreground/50"], [129, 44, 17, "fill-success"],
        [105, 51, 19, "fill-foreground/50"], [127, 51, 9, "fill-warning"],
        [100, 58, 12, "fill-brand-text"], [115, 58, 15, "fill-foreground/50"],
        [95, 65, 4, "fill-foreground/50"],
        [95, 79, 15, "fill-brand-text"], [113, 79, 28, "fill-foreground/50"],
        [100, 86, 21, "fill-foreground/50"],
      ]}
    />
  </>
);

/** A lead's tasks, with its workers' under them, each with its state. */
const Board = () => (
  <>
    {([
      [60, 10, 50, "fill-brand-text"],
      [69, 25, 38, "fill-success"],
      [69, 40, 46, "fill-success"],
      [69, 55, 32, "fill-brand-text"],
      [60, 70, 42, "fill-warning"],
      [69, 85, 36, "fill-foreground/30"],
    ] as const).map(([x, y, width, color]) => (
      <g key={y}>
        <rect x={x} y={y} width="6" height="6" rx="1.25" className={color} />
        <Bars bars={[[x + 10, y + 1.5, width, "fill-foreground/50"], [142, y + 1.5, 10, WORDS]]} />
      </g>
    ))}
    <path d="M63 20V60M63 80V90" className="stroke-foreground/20" strokeWidth="0.75" />
  </>
);

const MAIN = { chat: Preview, ide: Code, board: Board } satisfies Record<WorkspaceMode, unknown>;

/** A small drawing of what a project opens on in each workspace mode. */
export const WorkspaceSketch = ({ mode }: { mode: WorkspaceMode }) => {
  const Main = MAIN[mode];
  return (
    <svg viewBox="0 0 160 100" className="block size-full">
      <Chat />
      <Main />
    </svg>
  );
};
