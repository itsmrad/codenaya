export type Tone = "quiet" | "loud" | "warm" | "play";

/** One look as data. */
export type Row = readonly [
  name: string,
  /** Keys of SUBJECTS and FEELS. */
  suits: string,
  tone: Tone,
  /** Each "main+second", ":soft", ":strong" or ":full" behind. */
  colours: string,
  /** Keys of FONT_PAIRS. */
  fonts: string,
  /** Corners, lines, depth, texture, space; "dark" behind where it lives in the dark. */
  parts: string,
  signature: string,
  /** What people call it, between commas; behind "|" how they describe it without a name. */
  says?: string,
  /** The page frames it lives in, best first; without any its tone decides. */
  kits?: string,
  /** Only for those who ask for it: never a surprise. */
  asked?: "asked",
];
