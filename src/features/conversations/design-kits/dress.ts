import { FONT_PAIRS, type FontPairName, type Style } from "./style";

/** Each kind of part: what the agent reads about it. The code below is changed to match. */
const SAYS = {
  corners: { sharp: "square corners, circles stay round", soft: "10-12px corners", round: "28px boxes, full buttons" },
  lines: { none: "no lines", thin: "1px border-border lines", thick: "3px border-foreground lines" },
  depth: {
    flat: "no shadows", lifted: "soft shadows", hard: "hard 6px box shadows", glass: "see-through boxes (.surface) that blur the colours or picture behind them", clay: "puffy boxes and buttons with an inner light (.surface)",
    raised: "boxes and buttons pushed out of the ground they stand on (.surface)", bevel: "old desktop edges, light above and dark below (.surface)", glow: "boxes and buttons edged with light (.surface)",
  },
  space: { airy: "a third more space", normal: "", dense: "a third less space, controls 44px" },
} satisfies { [Part in "corners" | "lines" | "depth" | "space"]: Record<Style[Part], string> };

const RADIUS = { sharp: "0rem", soft: "0.625rem", round: "1.5rem" };
/** Headings in these run out of a phone at the size of a normal face. */
const WIDE: readonly FontPairName[] = ["unbounded", "bungee", "orbitron", "chango", "syne", "space-mono", "jetbrains-mono", "ibm-plex-mono", "special-elite", "titan-one", "shrikhand", "alfa-slab-one", "archivo-black", "limelight", "rye", "cinzel"];

const shadow = (value: string) => `border: 0; box-shadow: ${value};`;
/** What the class `surface` means for the depths no utility class has. */
const SURFACES: Partial<Record<Style["depth"], string>> = {
  glass: ".surface { background-color: color-mix(in oklab, var(--card) 78%, transparent); backdrop-filter: blur(16px) saturate(1.4); border: 1px solid color-mix(in oklab, var(--foreground) 18%, transparent); box-shadow: 0 14px 36px rgb(0 0 0 / .12); }",
  clay: `.surface { ${shadow("inset 0 -9px 16px rgb(0 0 0 / .1), inset 0 8px 12px rgb(255 255 255 / .35), 0 16px 32px rgb(0 0 0 / .16)")} }`,
  raised: `.surface { ${shadow("9px 9px 22px rgb(0 0 0 / .17), -9px -9px 22px rgb(255 255 255 / .8)")} }\n.dark .surface { box-shadow: 9px 9px 22px rgb(0 0 0 / .5), -7px -7px 18px rgb(255 255 255 / .06); }`,
  bevel: `.surface { ${shadow("inset 2px 2px 0 rgb(255 255 255 / .65), inset -2px -2px 0 rgb(0 0 0 / .4), 0 0 0 1px var(--foreground)")} }`,
  glow: ".surface { border: 1px solid var(--primary); box-shadow: 0 0 22px color-mix(in oklab, var(--primary) 45%, transparent); }",
};

/** A tile for the page's ground: grey at low strength, so it holds in both modes and under text. No gradients. */
const tile = (size: number, shape: string) => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}'%3E${shape}%3C/svg%3E")`;
const TILES: Record<Style["texture"], string> = {
  plain: "",
  paper: tile(160, "%3Cfilter id='g'%3E%3CfeTurbulence baseFrequency='.7'/%3E%3CfeColorMatrix values='0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 .3 0 0 0 0'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23g)'/%3E"),
  dots: tile(22, "%3Ccircle cx='3' cy='3' r='1.5' fill='%23888' opacity='.28'/%3E"),
  grid: tile(28, "%3Cpath d='M0 .5h28M.5 0v28' stroke='%23888' opacity='.2'/%3E"),
  stripes: tile(28, "%3Cpath d='M0 0h14v28H0z' fill='%23888' opacity='.07'/%3E"),
  halftone: tile(24, "%3Cg fill='%23888' opacity='.2'%3E%3Ccircle cx='6' cy='6' r='4'/%3E%3Ccircle cx='18' cy='18' r='2.5'/%3E%3C/g%3E"),
  scanlines: tile(4, "%3Cpath d='M0 0h4v1.5H0z' fill='%23888' opacity='.16'/%3E"),
  checks: tile(48, "%3Cpath d='M0 0h24v24H0zM24 24h24v24H24z' fill='%23888' opacity='.09'/%3E"),
  ruled: tile(36, "%3Cpath d='M0 35.5h36' stroke='%23888' opacity='.3'/%3E"),
  waves: tile(40, "%3Cg fill='none' stroke='%23888' opacity='.2'%3E%3Ccircle cx='20' cy='40' r='19'/%3E%3Ccircle cx='20' cy='40' r='12'/%3E%3Ccircle cx='0' cy='20' r='19'/%3E%3Ccircle cx='40' cy='20' r='19'/%3E%3C/g%3E"),
  zigzag: tile(32, "%3Cpath d='M0 24L8 8l8 16 8-16 8 16' fill='none' stroke='%23888' stroke-width='2' opacity='.16'/%3E"),
  terrazzo: tile(120, "%3Cpath d='M12 14l16-6 8 12-14 9zM74 20l12 6-4 14-15-5zM40 62l18 4-6 15-16-7zM92 78l14-8 7 13-13 7zM10 98l13-6 6 12-12 7z' fill='%23888' opacity='.12'/%3E"),
  stars: tile(110, "%3Cg fill='%23888' opacity='.4'%3E%3Ccircle cx='14' cy='22' r='1.4'/%3E%3Ccircle cx='70' cy='12' r='1'/%3E%3Ccircle cx='96' cy='64' r='1.6'/%3E%3Ccircle cx='30' cy='88' r='1.2'/%3E%3Cpath d='M56 44l2 7 7 2-7 2-2 7-2-7-7-2 7-2z'/%3E%3C/g%3E"),
  weave: tile(24, "%3Cpath d='M0 3h12v6H0zM15 12h6v12h-6z' fill='%23888' opacity='.1'/%3E"),
  tiles: tile(64, "%3Cpath d='M32 4l8 20 20 8-20 8-8 20-8-20-20-8 20-8zM0 0h9L0 9zM64 0v9l-9-9zM0 64v-9l9 9zM64 64h-9l9-9z' fill='none' stroke='%23888' stroke-width='1.5' opacity='.25'/%3E"),
  // One picture behind the page, not a tile: its rays end far outside.
  sunburst: "", orbs: "",
};
/** Grounds that are one large flat shape in the theme's colours. */
const GROUNDS: Partial<Record<Style["texture"], string>> = {
  sunburst: 'body::before { content: ""; position: fixed; inset: -60vmax; z-index: -1; background: color-mix(in oklab, var(--field-1) 34%, var(--background)); clip-path: polygon(50% 50%,100% 50%,98% 63%,50% 50%,93% 75%,85% 85%,50% 50%,75% 93%,63% 98%,50% 50%,50% 100%,37% 98%,50% 50%,25% 93%,15% 85%,50% 50%,7% 75%,2% 63%,50% 50%,0% 50%,2% 37%,50% 50%,7% 25%,15% 15%,50% 50%,25% 7%,37% 2%,50% 50%,50% 0%,63% 2%,50% 50%,75% 7%,85% 15%,50% 50%,93% 25%,98% 37%); }',
  orbs: 'body::before, body::after { content: ""; position: fixed; z-index: -1; width: 58vmax; aspect-ratio: 1; border-radius: 50%; background: color-mix(in oklab, var(--field-1) 45%, var(--background)); right: -14vmax; top: -22vmax; }\nbody::after { background: color-mix(in oklab, var(--field-2) 45%, var(--background)); right: auto; top: auto; left: -20vmax; bottom: -26vmax; }',
};

const ROUNDED = /(?<![\w-])rounded(-(?:[trbl]{1,2}|[se]{1,2}))?(?:-(?:none|xs|sm|md|lg|xl|[234]xl|full|\[[^\]\s]+\]))?(?![\w-])/g;
/** One string of classes in the corners, lines and depth of the style. */
const inClasses = (classes: string, { corners, lines, depth }: Style): string => {
  const box = /(?<![\w:-])bg-card(?![\w-])/.test(classes) && /(?<![\w-])rounded/.test(classes);
  const circle = /(?<![\w-])(?:size-|aspect-square)|(?<![\w-])absolute [^"]*inset-/.test(classes);
  const button = /(?<![\w:-])bg-(?:primary|secondary)(?![\w-])/.test(classes) && /(?<![\w-])(?:min-)?h-|(?<![\w-])px-/.test(classes);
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
  else if (SURFACES[depth]) {
    if (box) result = `${depth === "raised" ? result.replace(/(?<![\w:-])bg-card(?![\w-])/, "bg-background") : result} surface`;
    else if (button && depth !== "glass") result += " surface";
  } else if (box) result += depth === "hard" ? " border-2 border-foreground shadow-[6px_6px_0_var(--foreground)]" : " shadow-xl";
  // Running text in a face made for headlines cannot be read.
  if (/(?<![\w:-])text-(?:base|lg|xl|\[(?:1\d|2[0-3])px\])(?![\w-])/.test(result)) result = result.replace(/ ?(?<![\w-])font-display(?![\w-])/, "");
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
export const cssOf = ({ texture, fonts, depth }: Style) =>
  // Big names in a list or a link are headings to the eye, whatever their tag.
  `${oneWeight(fonts) ? "* { font-synthesis: none; }\n" : ""}h1, h2, h3, [class*="[clamp"] { font-family: var(--font-display); overflow-wrap: break-word; }${TILES[texture] ? `\nbody { background-image: ${TILES[texture]}; }` : ""}${[GROUNDS[texture], SURFACES[depth]].filter(Boolean).map((css) => `\n${css}`).join("")}${texture === "plain" ? "" : "\nNo bg-background wrappers over it."}${WIDE.includes(fonts) ? "\nWide face: headings a third smaller." : ""}`;

/** The parts in words, and the one idea as data. */
export const styleLines = (style: Style) =>
  `Shape, above all: ${[SAYS.corners[style.corners], SAYS.lines[style.lines], SAYS.depth[style.depth], SAYS.space[style.space]].filter(Boolean).join("; ")}.
One signature, whole, large on top: "${style.signature}".`;
