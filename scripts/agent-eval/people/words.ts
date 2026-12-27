import { openingPalette, pickDesignKit } from "../../../src/features/conversations/design-kits";
import { setupQuestionFor } from "../../../src/features/conversations/setup-questions";
import type { Person } from "./people";

/** Kits and palettes also depend on the project's id, so a person is tried as several projects. */
const SEEDS = ["bench-1", "bench-2", "bench-3", "bench-4", "bench-5"];

/** Hue in degrees, saturation and lightness from 0 to 1. */
const hsl = (hex: string) => {
  const [r, g, b] = hex.slice(1).match(/../g)!.map((pair) => parseInt(pair, 16) / 255);
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [range, lightness] = [max - min, (max + min) / 2];
  if (range === 0) return { hue: 0, saturation: 0, lightness };
  const sector = max === r ? (g - b) / range : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return { hue: (sector * 60 + 360) % 360, saturation: range / (1 - Math.abs(2 * lightness - 1)), lightness };
};

/** What a person's words alone get wrong today: kit, colours and question. */
export const misses = ({ first, words = {} }: Person): string[] => {
  const found = new Set<string>();
  for (const seed of SEEDS) {
    const name = pickDesignKit(first, seed);
    if (!name) { found.add("no kit"); continue; }
    if (words.notKits?.includes(name)) found.add(`kit ${name}`);
    const palette = openingPalette(name, seed, first);
    // The ground and the accent: what they see first.
    const colours = [palette[0], palette[4]].map(hsl);
    const { hue, soft } = words;
    if (hue && !colours.some((colour) => colour.saturation > 0.2 && [0, 360].some((turn) => colour.hue + turn >= hue[0] && colour.hue + turn <= hue[1]))) found.add("not their colour");
    if (soft && colours.some(({ saturation, lightness }) => saturation > 0.8 && lightness > 0.35 && lightness < 0.68)) found.add("not soft");
  }
  const asked = setupQuestionFor(first)?.id;
  if (asked && words.notAsked?.includes(asked)) found.add(`asks about ${asked}`);
  return [...found];
};
