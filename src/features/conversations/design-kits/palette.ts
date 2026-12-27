import { contrastRatio, toHex } from "@/features/projects/theme";

import { isPurple } from "../inngest/tools/banned-styles";
import type { Colours } from "./colour-words";
import type { KitTheme } from "./kit";

export type { Colours };
/** Lightness 0 to 1, chroma, hue in degrees. */
type Tone = [number, number, number];

/** Text on the fields, in both modes: kitTokens hands it out as field-foreground. */
export const FIELD_TEXT = "#11110F";
/** A little above AA, since the tokens round and mix. */
const READABLE = 4.6;

/** sRGB hex to OKLCH, Björn Ottosson's matrices; the way back is `toHex`. */
export const toOklch = (hex: string): Tone => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459945 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const [x, y] = [1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(x, y), ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360];
};

/** The hex of a tone. What sRGB cannot show loses chroma, never its hue or lightness. */
const hexOf = ([l, c, h]: Tone): string => {
  const hex = toHex(`oklch(${[l, c, h].map((part) => part.toFixed(5)).join(" ")})`)!.toUpperCase();
  const back = toOklch(hex);
  return c < 0.004 || (Math.abs(back[0] - l) < 0.008 && Math.abs(back[1] - c) < 0.008) ? hex : hexOf([l, c * 0.94, h]);
};

const weakest = (hex: string, on: string[]) => Math.min(...on.map((other) => contrastRatio(hex, other)));
/** The first tone from here, going darker or lighter, that has this contrast with all of `on`. */
const until = ([l, c, h]: Tone, step: number, on: string[], ratio = READABLE): string => {
  const hex = hexOf([l, c, h]);
  return weakest(hex, on) >= ratio || l + step <= 0 || l + step >= 1 ? hex : until([l + step, c, h], step, on, ratio);
};
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** How different two tones are to the eye: 0.02 is hardly seen. */
const apart = ([l1, c1, h1]: Tone, [l2, c2, h2]: Tone) => Math.sqrt((l1 - l2) ** 2 + c1 ** 2 + c2 ** 2 - 2 * c1 * c2 * Math.cos(((h1 - h2) * Math.PI) / 180));

/** A drawing in two fields nobody can tell apart, or in the colour of the page, vanishes: such a field goes behind the others. */
const distinct = (fields: string[], ground: string) => {
  const far = (hex: string, other: string, least: number) => apart(toOklch(hex), toOklch(other)) >= least;
  const clear = fields.map((hex, at) => far(hex, ground, 0.06) && fields.slice(0, at).every((other) => !far(other, ground, 0.06) || far(hex, other, 0.08)));
  return [...fields.filter((_, at) => clear[at]), ...fields.filter((_, at) => !clear[at])];
};

/** Also the pale lilacs that are too faint for `isPurple`. */
const leansPurple = (hex: string) => {
  const [, chroma, hue] = toOklch(hex);
  return isPurple(hex) || (chroma > 0.02 && hue > 275 && hue < 330);
};

/**
 * A whole theme from the colour somebody named.
 * soft: the page and its large areas are tones of it, nothing is deep or glaring; it starts light.
 * normal: it is the accent, as named, on calm surfaces.
 * strong: the same accent, with a page tinted by it and full fields.
 * full: the page itself is that colour, by day.
 * `second` is the first field; next to a pale or black main colour, which is a ground, it is the accent.
 */
export const paletteFrom = (main: string, strength: Colours["strength"], second?: string): KitTheme => {
  const [mainL, mainC, mainH] = toOklch(main);
  const pale = mainL > 0.85 && mainC < 0.05;
  const black = mainL < 0.25 && mainC < 0.04;
  const soft = strength === "soft";
  const swap = second !== undefined && (pale || black);
  // What carries the accent and the fields. A soft pale colour is wanted for its own sake, so there the page keeps its hue.
  const lead = swap && !black ? second : main;
  const [leadL, leadC, leadH] = toOklch(lead);
  const purple = [main, second].some((hex) => hex && leansPurple(hex));
  /** A tone with at most the chroma of the named colour, so that grey stays grey. */
  const tint = (l: number, c: number): Tone => [l, Math.min(c, mainC), mainH];
  const leadTint = (l: number, c: number): Tone => [l, Math.min(c, leadC), leadH];
  /** Navy and sky blue lean towards purple when their lightness changes; nobody asked for that. */
  const plain = (hex: string): string => {
    if (purple || !isPurple(hex)) return hex;
    const [l, c, h] = toOklch(hex);
    return plain(hexOf(h > 300 ? [l, c, h + 4] : [l, c * 0.97, h - 4]));
  };

  // Fields: near-black text reads on each, so the named colour is lifted where it is too deep.
  const readable = (hex: string) => (contrastRatio(FIELD_TEXT, hex) >= READABLE ? hex : until(toOklch(hex), 0.01, [FIELD_TEXT]));
  /** A brown, slate or grey that is only just readable is a muddy block; it goes on to a clean light tone. */
  const field = (hex: string) => {
    const [l, c, h] = toOklch(hex);
    return c < 0.1 && l < 0.78 ? hexOf([0.82, c, h]) : readable(hex);
  };
  /** Taking the purple out can make it muddy again. */
  const clean = (hex: string): string => { const next = plain(field(hex)); return next === hex ? hex : clean(next); };
  /** Black lifted is a plain grey, and no field. */
  const inky = (hex: string) => toOklch(hex)[0] < 0.3 && toOklch(hex)[1] < 0.04;
  const fieldL = soft ? [0.9, 0.87, 0.92, 0.84, 0.89] : [0.8, 0.84, 0.88, 0.76, 0.86];
  const fieldC = soft ? 0.06 : strength === "strong" ? 0.17 : 0.11;
  const others = [0, 35, -35, 70, -70, 105, 140].map((turn, index): Tone => (leadC < 0.02
    ? [0.92 - index * 0.03, leadC, leadH]
    : [fieldL[index % 5], Math.min(fieldC, leadC * 1.2), leadH + turn])).map(hexOf).filter((hex) => purple || !leansPurple(hex));
  const given = second && !(swap && !black) ? [soft ? hexOf([clamp(toOklch(second)[0], 0.8, 0.92), Math.min(toOklch(second)[1], 0.09), toOklch(second)[2]]) : second] : [];
  const own = soft ? hexOf(leadTint(clamp(leadL, 0.86, 0.92), 0.08)) : lead;
  const rest = [...others.slice(1), others[0]];
  const fields = [...(given.some(inky) ? rest.splice(0, 1) : given), // White on a white page is no field.
    ...(pale && !swap && !soft ? [] : [own]), ...rest].filter((hex) => !inky(hex)).slice(0, 5).map(clean);

  const onto = (accent: string, tones: string[]) => tones.find((tone) => contrastRatio(tone, accent) >= READABLE);
  /** The accent as named where some text reads on it, else moved a little. */
  const accentOf = (tone: Tone, step: number, texts: string[], paper: string[], ratio: number): [string, string] => {
    const hex = plain(hexOf(tone));
    const text = onto(hex, texts);
    return (text && weakest(hex, paper) >= ratio) || tone[0] + step <= 0.05 || tone[0] + step >= 0.98
      ? [hex, text ?? (contrastRatio("#FFFFFF", hex) > contrastRatio("#000000", hex) ? "#FFFFFF" : "#000000")]
      : accentOf([tone[0] + step, tone[1], tone[2]], step, texts, paper, ratio);
  };

  if (soft) {
    const ground = plain(hexOf(tint(0.955, 0.028)));
    const laid = distinct(fields, ground);
    const surface = plain(hexOf(tint(0.985, 0.01)));
    // A pastel has little colour left; its buttons take some more to be seen as pink or blue.
    const accent = plain(hexOf([clamp(leadL - 0.05, 0.79, 0.83), Math.min(0.09, leadC < 0.02 ? leadC : leadC * 1.5), leadH]));
    const papers = [ground, surface, accent, ...fields];
    const text = plain(until(tint(0.32, 0.05), -0.01, papers, 6.5));
    const quiet = plain(until(tint(0.46, 0.045), -0.01, papers));
    const night = plain(hexOf(tint(0.27, 0.016)));
    const nightSurface = plain(hexOf(tint(0.315, 0.02)));
    return {
      light: [ground, surface, text, quiet, accent, text],
      dark: [night, nightSurface, plain(hexOf(tint(0.89, 0.016))), plain(until(tint(0.75, 0.02), 0.01, [night, nightSurface], 5.2)), plain(hexOf(leadTint(0.74, 0.07))), plain(hexOf(tint(0.2, 0.02)))],
      fields: laid,
      // Pale fields would glare on a dim page.
      dimFields: laid.map((hex) => plain(readable(hexOf([clamp(toOklch(hex)[0] - 0.17, 0.62, 0.77), Math.min(toOklch(hex)[1], 0.06), toOklch(hex)[2]])))),
      soft: true,
      first: black ? "dark" : "light",
    };
  }

  if (strength === "full" && !pale && !black) {
    // A middling colour moves to where text reads on it, whichever way is shorter.
    const [up, down] = [until([mainL, mainC, mainH], 0.01, [FIELD_TEXT], 7), until([mainL, mainC, mainH], -0.01, ["#FFFFFF"], 5.6)];
    const inked = toOklch(up)[0] - mainL <= mainL - toOklch(down)[0];
    const ground = plain(inked ? up : down);
    const [groundL, groundC] = toOklch(ground);
    const surface = plain(hexOf([inked ? 0.975 : groundL - 0.07, inked ? 0.012 : groundC, mainH]));
    const papers = [ground, surface];
    const text = inked ? plain(until(tint(0.22, 0.04), -0.01, papers, 6.8)) : "#FFFFFF";
    const quiet = plain(until(tint(inked ? 0.38 : 0.88, 0.04), inked ? -0.01 : 0.01, papers));
    const on = second && onto(second, ["#FFFFFF", text, FIELD_TEXT]);
    return {
      light: [ground, surface, text, quiet, ...(second && on && weakest(second, papers) >= 3 ? [second.toUpperCase(), on] as const : [text, inked ? surface : ground] as const)],
      dark: paletteFrom(main, "strong", second).dark,
      // A field in the colour of the page is none.
      fields: distinct([...given, hexOf([0.95, Math.min(0.045, mainC), mainH]), ...rest, ...[150, 210, 120].map((turn) => hexOf([0.9, 0.09, mainH + turn]))].filter((hex) => !inky(hex) && (purple || !leansPurple(hex))).map(clean).filter((hex) => apart(toOklch(hex), toOklch(ground)) >= 0.09), ground).slice(0, 5),
      first: "light",
    };
  }

  const strong = strength !== "normal";
  const ground = plain(hexOf(pale ? [Math.max(mainL, 0.94), mainC, mainH] : tint(strong ? 0.94 : 0.985, strong ? 0.045 : 0.006)));
  const surface = plain(hexOf(tint(strong || pale ? 0.985 : 1, strong || pale ? 0.012 : 0)));
  const papers = [ground, surface, ...fields.filter((hex) => contrastRatio(FIELD_TEXT, hex) > 8)];
  const text = plain(until(tint(0.24, 0.035), -0.01, papers, 7));
  const quiet = plain(until(tint(0.48, 0.03), -0.01, papers, 4.9));
  // Bottle green or navy, strong, is the dark page itself.
  const deep = strong && mainL < 0.36 && mainC >= 0.04;
  const night = plain(hexOf(deep ? [mainL, mainC, mainH] : tint(strong ? 0.2 : 0.18, strong ? 0.035 : 0.01)));
  const nightSurface = plain(hexOf(deep ? [mainL + 0.06, mainC, mainH] : tint(strong ? 0.26 : 0.235, strong ? 0.045 : 0.014)));
  const nightText = plain(hexOf(tint(0.95, 0.01)));
  // White or cream alone cannot be a button on a white page, nor black on a black one: there the text's tone is it.
  const day: [string, string] = pale && !swap ? [text, ground]
    : black ? [main.toUpperCase(), (second && onto(main, [second])) || "#FFFFFF"]
    : accentOf([leadL, leadC, leadH], -0.01, ["#FFFFFF", text, FIELD_TEXT], [ground], 1.25);
  const evening: [string, string] = black && !swap ? [nightText, night]
    : accentOf(black || (deep && second) ? toOklch(second!) : [leadL, leadC, leadH], 0.01, ["#FFFFFF", night, FIELD_TEXT], [night, nightSurface], 3);
  return {
    light: [ground, surface, text, quiet, ...day],
    dark: [night, nightSurface, nightText, plain(until(tint(0.74, 0.02), 0.01, [night, nightSurface], 5.2)), ...evening],
    fields: distinct(fields, ground),
    ...(black ? { first: "dark" as const } : {}),
  };
};
