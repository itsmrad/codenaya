import type { ProjectFile } from "@/features/sandbox-preview/server/project-sandbox";

import { everyColour, NEGATION } from "../../design-kits/colour-words";
import { STYLE_BAN } from "../../design-style";

/**
 * Purple, gradients and blur blobs in a new app whose user never asked for
 * them (STYLE_BAN). Plain text matching over files checkBuild has already
 * read; like the broken-image warning it never fails the check.
 */

const SOURCE_FILE = /^(?:index\.html|src\/.+\.(?:html|[cm]?[jt]sx?|css|scss))$/;
/** Lines listed for the agent; the rest are only counted. */
const MAX_FINDINGS = 12;

const PURPLE_NAME = /\b(?:bg|text|border|ring|from|via|to|fill|stroke|shadow|outline|accent|decoration|divide|caret)-(?:purple|violet|indigo|fuchsia)-\d{2,3}\b|:\s*["']?(?:rebecca)?(?:purple|violet|indigo)\b["']?\s*[;,}]/;
const COLOR = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b|\b(?:oklch|hsla?|rgba?)\([^()]*\)/gi;
/** A mask or a clip fades an edge: no colour of its own. */
const GRADIENT = /\b(?:repeating-)?(?:linear|radial|conic)-gradient\(|\bbg-(?:gradient-to-[a-z]{1,2}|(?:linear|radial|conic)(?:-|\b))|<(?:linear|radial)Gradient\b/;
const MASK = /\bmask(?:-image|Image)?\b/;
const BLOB = /(?<!backdrop-)\bblur-(?:2xl|3xl)\b/;

/** HSL hue and saturation of an rgb colour, each channel 0 to 1. */
const hueOf = (r: number, g: number, b: number) => {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return { hue: 0, chroma: 0 };
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: h * 60, chroma: d };
};

/** Violet to purple, strong enough to be seen as a colour. Blue and pink are not. */
export const isPurple = (color: string): boolean => {
  const numbers = (color.match(/-?[\d.]+/g) ?? []).map(Number);
  if (/^oklch/i.test(color)) return numbers[1] >= 0.06 && numbers[2] >= 275 && numbers[2] <= 325;
  if (/^hsl/i.test(color)) {
    const [hue, saturation, lightness] = numbers;
    return hue >= 238 && hue <= 300 && saturation >= 25 && lightness >= 15 && lightness <= 95;
  }
  const [r, g, b] = color[0] === "#"
    ? (color.length === 4 ? [...color.slice(1)].map((c) => c + c) : color.slice(1).match(/../g)!).map((c) => parseInt(c, 16) / 255)
    : numbers.map((n) => n / 255);
  const { hue, chroma } = hueOf(r, g, b);
  return chroma >= 0.15 && hue >= 238 && hue <= 300;
};

/** Whether the user names it in a clause that does not turn it down. */
export const asks = (words: string, name: RegExp) =>
  words.split(/[.!?;\n]|\bbut\b/i).some((clause) => {
    const at = clause.search(name);
    return at >= 0 && !NEGATION.test(clause.slice(0, at));
  });

/** Looks that are made of purple and of colours that run into each other: who names one wants them. */
export const LOOKS_OF_BOTH = /\b(?:vapou?r ?wave|synth ?wave|out ?run|aurora|holograph\w*|iridescen\w+)\b/i;

/**
 * The lines with a banned look, as "path:line: text". `userWords` is all the
 * user wrote for this app; what it asks for is allowed.
 */
export const bannedStyles = (files: ProjectFile[], userWords: string): string[] => {
  const purple = !asks(userWords, /\b(?:purple|violet|indigo|lilac|lavend[ae]r|plum|magenta|fuchsia|mauve|wisteria|orchid|periwinkle|aubergine|eggplant|amethyst|baingani|jamuni|beguni)/i) &&
    !asks(userWords, LOOKS_OF_BOTH) && !everyColour(userWords).some(isPurple);
  const gradient = !asks(userWords, /\bgradient/i) && !asks(userWords, LOOKS_OF_BOTH);
  const blob = !asks(userWords, /\b(?:glow|blob|blur|aurora)/i);
  const found: string[] = [];
  for (const { path, content } of files) {
    if (!SOURCE_FILE.test(path)) continue;
    for (const [i, line] of content.split("\n").entries()) {
      if ((purple && (PURPLE_NAME.test(line) || (line.match(COLOR) ?? []).some(isPurple))) ||
        (gradient && GRADIENT.test(line) && !MASK.test(line)) || (blob && BLOB.test(line))) {
        found.push(`${path}:${i + 1}: ${line.trim().slice(0, 140)}`);
      }
    }
  }
  return found;
};

/** Appended to a passing checkBuild result, for the agent to repair before it finishes. */
export const bannedStylesWarning = (found: string[]) =>
  `\nWarning: this app has a look the user did not ask for. ${STYLE_BAN} ` +
  "Change these lines to flat colours from the app's design direction (purple to its accent, a gradient to one solid token), then call checkBuild once more:\n- " +
  found.slice(0, MAX_FINDINGS).join("\n- ") +
  (found.length > MAX_FINDINGS ? `\n- and ${found.length - MAX_FINDINGS} more lines like these` : "");
