/**
 * One glyph family on a 5x5 cell grid. Legend, one character per cell:
 *
 *   .  empty       #  full square      0  full square with a round hole
 *   o  circle      x  diamond
 *   7 9 1 3        quarter round; the digit's keypad corner is the rounded one
 *
 * Rules: cells touch and fuse into one mass. A loose circle is light or a seed, never decoration.
 * Two holes side by side are eyes, and only swarm roles have them.
 */
export type GlyphFrame = readonly [string, string, string, string, string];

export interface GlyphData {
  label: string;
  frames: readonly GlyphFrame[];
  /** Plays through once and rests on `still`, instead of looping. */
  once?: true;
  /** Frame shown when the glyph is not moving. */
  still: number;
}

export const GLYPHS = {
  // States: what an agent or a run is doing
  done: {
    label: "Done",
    once: true,
    still: 6,
    frames: [
      [".....", ".....", ".....", ".....", ".o..."],
      [".....", ".....", ".....", ".....", ".13.."],
      [".....", ".....", ".....", ".79..", ".13.."],
      [".....", ".....", "#9...", "1##..", ".13.."],
      [".....", ".....", "#9.#.", "1##3.", ".13.."],
      [".....", "...##", "#9.#3", "1##3.", ".13.."],
      ["...7#", "...##", "#9.#3", "1##3.", ".13.."],
    ],
  },
  failed: {
    label: "Failed",
    once: true,
    still: 5,
    frames: [
      [".....", ".....", "..o..", ".....", "....."],
      [".....", ".....", "..#..", ".....", "....."],
      ["#9...", "1#...", "..#..", ".....", "....."],
      ["#9...", "1#...", "..#..", "...#9", "...1#"],
      ["#9.7#", "1#.#3", "..#..", "...#9", "...1#"],
      ["#9.7#", "1#.#3", "..#..", "7#.#9", "#3.1#"],
    ],
  },
  needsYou: {
    label: "Needs you",
    still: 0,
    frames: [
      ["7###9", "#####", "#####", "1###3", ".#3.."],
      ["7###9", "#####", "#####", "1###3", ".#3.."],
      [".....", "7###9", "#####", "1###3", ".#3.."],
      ["7###9", "#####", "#####", "1###3", ".#3.."],
      [".....", "7###9", "#####", "1###3", ".#3.."],
      ["7###9", "#####", "#####", "1###3", ".#3.."],
    ],
  },
  queued: { label: "Queued", still: 0, frames: [[".....", ".....", "#####", ".....", "o.o.o"]] },
  reading: {
    label: "Reading",
    still: 0,
    frames: [
      ["#9.7#", "#.#.#", "#.#.#", "#.#.#", "1###3"],
      ["#9.7#", "###.#", "#.#.#", "#.#.#", "1###3"],
      ["#9.7#", "###.#", "###.#", "#.#.#", "1###3"],
      ["#9.7#", "###.#", "###.#", "###.#", "1###3"],
      ["#9.7#", "#####", "###.#", "###.#", "1###3"],
      ["#9.7#", "#####", "#####", "###.#", "1###3"],
      ["#9.7#", "#####", "#####", "#####", "1###3"],
    ],
  },
  running: {
    label: "Running",
    still: 3,
    frames: [
      [".....", "#....", ".#...", "#....", "....."],
      ["#....", ".#...", "#.#..", ".#...", "#...."],
      [".#...", "#.#..", ".#.#.", "#.#..", ".#..."],
      ["#.#..", ".#.#.", "..#.#", ".#.#.", "#.#.."],
      [".#.#.", "..#.#", "...#.", "..#.#", ".#.#."],
      ["..#.#", "...#.", "....#", "...#.", "..#.#"],
      ["...#.", "....#", ".....", "....#", "...#."],
    ],
  },
  open: { label: "To do", still: 0, frames: [["#####", "#...#", "#...#", "#...#", "#####"]] },
  stopped: { label: "Stopped", still: 0, frames: [[".....", ".###.", ".###.", ".###.", "....."]] },
  thinking: {
    label: "Thinking",
    still: 0,
    frames: [
      ["..79.", "7###9", "1###3", ".....", ".o..."],
      ["..79.", "7###9", "1###3", ".o...", "....."],
      [".79..", "7###9", "1###3", ".....", "....."],
      [".79..", "7###9", "1###3", ".....", "o...."],
      [".7#9.", "7###9", "1###3", ".....", "o...."],
      [".7#9.", "7###9", "1###3", ".....", ".o..."],
    ],
  },
  waiting: {
    label: "Waiting",
    still: 0,
    frames: [
      [".#.#.", ".#.#.", ".#.#.", ".#.#.", ".#.#."],
      ["...#.", ".#.#.", ".#.#.", ".#.#.", ".#.#."],
      ["...#.", ".#.#.", ".#.#.", ".#.#.", ".#..."],
      [".#.#.", ".#.#.", ".#.#.", ".#.#.", ".#.#."],
      [".#...", ".#.#.", ".#.#.", ".#.#.", ".#.#."],
      [".#...", ".#.#.", ".#.#.", ".#.#.", "...#."],
    ],
  },
  working: {
    label: "Working",
    still: 2,
    frames: [
      [".....", ".....", ".7#9.", ".###.", "#####"],
      ["..o..", ".....", ".7#9.", ".###.", "#####"],
      ["..o..", "o...o", ".7#9.", ".###.", "#####"],
      ["..o..", "o...o", ".7#9.", ".###.", "#####"],
      ["o.o.o", ".....", ".7#9.", ".###.", "#####"],
      ["o...o", ".....", ".7#9.", ".###.", "#####"],
    ],
  },
  writing: {
    label: "Writing",
    still: 3,
    frames: [
      ["..7#.", ".7##.", ".##3.", ".x...", "#...."],
      ["..7#.", ".7##.", ".##3.", ".x...", "##..."],
      ["...7#", "..7##", "..##3", "..x..", "###.."],
      ["...7#", "..7##", "..##3", "..x..", "####."],
      ["...7#", "..7##", "..##3", "..x..", "#####"],
      ["..7#.", ".7##.", ".##3.", ".x...", "....."],
    ],
  },

  // Swarm roles
  orchestrator: { label: "Orchestrator", still: 0, frames: [["o.o.o", ".....", "7###9", "#.#.#", "1###3"]] },
  subOrchestrator: { label: "Sub-orchestrator", still: 0, frames: [[".....", ".o.o.", "7###9", "#.#.#", "#####"]] },
  worker: { label: "Worker", still: 0, frames: [["#9.7#", ".1#3.", "7###9", "#.#.#", "1###3"]] },

  // Features
  checkpoint: { label: "Checkpoint", still: 0, frames: [["..##9", "..##3", "..#..", ".7#9.", "7###9"]] },
  connections: { label: "Connections", still: 0, frames: [[".#.#.", "#####", "#####", "1###3", "..#.."]] },
  credits: { label: "Credits", still: 0, frames: [[".7#9.", "7#.#9", "##.##", "1#.#3", ".1#3."]] },
  files: { label: "Files", still: 0, frames: [["7#9..", "####9", "#...#", "#####", "1###3"]] },
  github: { label: "GitHub sync", still: 0, frames: [["o...o", "#...#", "1#.#3", ".1#3.", "..#.."]] },
  keys: { label: "Keys", still: 0, frames: [[".7#9.", ".#0#.", ".1#3.", "..#..", "..##."]] },
  plan: { label: "Plan", still: 0, frames: [["o.#..", ".....", "o.##.", ".....", "o.###"]] },
  preview: { label: "Preview", still: 0, frames: [["7###9", "#..o#", "#...#", "#7#9#", "1###3"]] },
  publish: { label: "Publish", still: 0, frames: [["..#..", ".7#9.", ".#0#.", "7###9", "3.o.1"]] },
  skills: { label: "Skills", still: 0, frames: [[".7#9.", ".1#3.", "#9#7#", "1###3", "..#.."]] },
  swarm: { label: "Swarm", still: 0, frames: [[".7#9.", ".###.", ".1#3.", ".....", "o.o.o"]] },
  terminal: { label: "Terminal", still: 0, frames: [["#....", ".#...", "..#..", ".#...", "#..##"]] },

  // Bot marks: faces an owner picks. They carry no role or status.
  bird: { label: "Bird", still: 0, frames: [[".7#9.", ".#0##", "####.", "1###.", "..#.."]] },
  boat: { label: "Boat", still: 0, frames: [[".#9..", ".##9.", ".###.", ".....", "1###3"]] },
  fish: { label: "Fish", still: 0, frames: [[".....", "9.7#9", "###0#", "3.1#3", "....."]] },
  hare: { label: "Hare", still: 0, frames: [[".#.#.", ".#.#.", "7###9", "###0#", "1###3"]] },
  house: { label: "House", still: 0, frames: [["..#..", ".###.", "#####", "##.##", "##.##"]] },
  mushroom: { label: "Mushroom", still: 0, frames: [[".7#9.", "7#0#9", "#####", "..#..", ".7#9."]] },
  snail: { label: "Snail", still: 0, frames: [[".....", "7#9.o", "#0#.#", "1#3##", "####3"]] },
  umbrella: { label: "Umbrella", still: 0, frames: [["..#..", "7###9", "#.#.#", "..#..", ".13.."]] },
} as const satisfies Record<string, GlyphData>;

export type GlyphName = keyof typeof GLYPHS;

export const BOT_MARKS: GlyphName[] = ["bird", "boat", "fish", "hare", "house", "mushroom", "snail", "umbrella"];
