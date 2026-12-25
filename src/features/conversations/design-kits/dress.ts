import { FONT_PAIRS, type FontPairName, type Style } from "./style";

/** Each kind of part: what the agent reads about it. The code below is changed to match. */
const SAYS = {
  corners: { sharp: "square corners, circles stay round", soft: "10-12px corners", round: "28px boxes, full buttons" },
  lines: { none: "no lines", thin: "1px border-border lines", thick: "3px border-foreground lines" },
  depth: { flat: "no shadows", lifted: "soft shadows", hard: "hard 6px box shadows" },
  space: { airy: "a third more space", normal: "", dense: "a third less space, controls 44px" },
} satisfies { [Part in "corners" | "lines" | "depth" | "space"]: Record<Style[Part], string> };

const RADIUS = { sharp: "0rem", soft: "0.625rem", round: "1.5rem" };
/** Headings in these run out of a phone at the size of a normal face. */
const WIDE: readonly FontPairName[] = ["unbounded", "bungee", "orbitron", "chango", "syne", "space-mono", "jetbrains-mono", "ibm-plex-mono", "special-elite", "titan-one", "shrikhand", "alfa-slab-one", "archivo-black", "limelight", "rye", "cinzel"];

/** A tile for the page's ground: grey at low strength, so it holds in both modes and under text. No gradients. */
const tile = (size: number, shape: string) => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}'%3E${shape}%3C/svg%3E")`;
const TILES: Record<Style["texture"], string> = {
  plain: "",
  paper: tile(160, "%3Cfilter id='g'%3E%3CfeTurbulence baseFrequency='.7'/%3E%3CfeColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 .3 0 0 0 0'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23g)'/%3E"),
  dots: tile(22, "%3Ccircle cx='3' cy='3' r='1.5' fill='%23888' opacity='.28'/%3E"),
  grid: tile(28, "%3Cpath d='M0 .5h28M.5 0v28' stroke='%23888' opacity='.2'/%3E"),
  stripes: tile(28, "%3Cpath d='M0 0h14v28H0z' fill='%23888' opacity='.07'/%3E"),
};

const ROUNDED = /(?<![\w-])rounded(-(?:[trbl]{1,2}|[se]{1,2}))?(?:-(?:none|xs|sm|md|lg|xl|[234]xl|full|\[[^\]\s]+\]))?(?![\w-])/g;
/** One string of classes in the corners, lines and depth of the style. */
const inClasses = (classes: string, { corners, lines, depth }: Style): string => {
  const box = /(?<![\w:-])bg-card(?![\w-])/.test(classes) && /(?<![\w-])rounded/.test(classes);
  const circle = /(?<![\w-])(?:size-|aspect-square)/.test(classes);
  let result = classes.replace(ROUNDED, (found, side = "") => {
    if (found.endsWith("-full")) return circle || corners === "round" ? found : `rounded${side}-${corners === "sharp" ? "none" : "xl"}`;
    return `rounded${side}-${{ sharp: "none", soft: "xl", round: "[28px]" }[corners]}`;
  });
  if (lines === "thick") {
    result = result.replace(/(?<![\w-])(border(?:-[trblxy])?|divide-[xy])(?![\w-])/g, "$1-3").replace(/(?<![\w-])(border|divide)-border(?![\w-])/g, "$1-foreground");
  } else if (lines === "none" && /(?<![\w-])(?:border|divide)-border(?![\w-])/.test(classes)) {
    result = result.replace(/(?<![\w-])(?:\w+:)*(?:border|divide)(?:-[trblxy])?(?:-(?:\d|border|\[\d+px\]))?(?![\w-]) ?/g, "");
  }
  if (depth === "flat") result = result.replace(/ ?(?<![\w-])(?:\w+:)*shadow(?:-[^\s"]+)?(?![\w-])/g, "");
  else if (box) result += depth === "hard" ? " border-2 border-foreground shadow-[6px_6px_0_var(--foreground)]" : " shadow-xl";
  return result === classes ? result : result.trim();
};

/** The browser would smear such a heading face into a bold one. */
const oneWeight = (fonts: FontPairName) => Math.max(...FONT_PAIRS[fonts].heading[1]) <= 400;

/** The kit's code in this style. Only strings change, so it stays the code that was checked. */
export const codeInStyle = (code: string, style: Style) => {
  const shaped = code.replace(/"[^"\n]*"/g, (classes) => `"${inClasses(classes.slice(1, -1), style)}"`)
    .replace(/(<rect[^>]*?) rx="\d\d"/g, style.corners === "sharp" ? "$1" : "$&");
  return !oneWeight(style.fonts) ? shaped : shaped.replace(/(<h[1-4][^>]*?|(?:text-\[clamp|font-display)[^"]*? )(?<![\w-])font-(?:medium|semibold|bold|extrabold|black)(?![\w-])/g, "$1font-normal");
};

/** The style brings its own faces: a line, not a serif line. */
export const facesOut = (text: string) => text.replace(/\b(?:serif|pixel) (?=line|masthead|headlines?|names)/g, "").replace(/\b(?:book face|serif)\b/g, "heading face");

/** The kit's rules without what the style decides: corners, shadows, and how to vary it. */
export const rulesInStyle = (rules: string[], style: Style) => rules
  .filter((rule) => !rule.startsWith("Vary:"))
  .map((rule) => inClasses(rule, { ...style, depth: "lifted" }).split(/(?<=[.!?]) (?=[A-Z])/)
    .filter((sentence) => sentence.length > 200 || !/\b(?:corners?|radius|shadows?|\dpx lines|hairlines?)\b/i.test(sentence)).join(" "))
  .filter(Boolean);

export const radiusOf = ({ corners }: Style) => RADIUS[corners];

/** What goes into the theme file beside the tokens. */
export const cssOf = ({ texture, fonts }: Style) =>
  // Big names in a list or a link are headings to the eye, whatever their tag.
  `${oneWeight(fonts) ? "* { font-synthesis: none; }\n" : ""}h1, h2, h3, [class*="[clamp"] { font-family: var(--font-display); overflow-wrap: break-word; }${TILES[texture] ? `\nbody { background-image: ${TILES[texture]}; } (no bg-background wrappers)` : ""}${WIDE.includes(fonts) ? "\nWide face: headings a third smaller." : ""}`;

/** The parts in words, and the one idea as data. */
export const styleLines = (style: Style) =>
  `Shape, above all: ${[SAYS.corners[style.corners], SAYS.lines[style.lines], SAYS.depth[style.depth], SAYS.space[style.space]].filter(Boolean).join("; ")}.
One signature, whole, large on top: "${style.signature}".`;
