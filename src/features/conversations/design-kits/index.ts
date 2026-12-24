import { contrastRatio } from "@/features/projects/theme";

import { STYLE_BAN } from "../design-style";
import { asks } from "../inngest/tools/banned-styles";
import { arcade } from "./arcade";
import { bigButtons } from "./big-buttons";
import { bookingBoard } from "./booking-board";
import { brightShop } from "./bright-shop";
import { cleanTable } from "./clean-table";
import { colourBlocks } from "./colour-blocks";
import { drawnSite } from "./drawn-site";
import { friendlyChat } from "./friendly-chat";
import { frontPage } from "./front-page";
import { invitation } from "./invitation";
import { THEME_SWITCH, type DesignKit, type KitTheme } from "./kit";
import { livingScene } from "./living-scene";
import { loudPoster } from "./loud-poster";
import { nightLime } from "./night-lime";
import { photoFeed } from "./photo-feed";
import { photoMarket } from "./photo-market";
import { photoNames } from "./photo-names";
import { plainNumbers } from "./plain-numbers";
import { quietLuxury } from "./quiet-luxury";
import { quietPage } from "./quiet-page";
import { retroDial } from "./retro-dial";
import { ribbonRows } from "./ribbon-rows";
import { sidePanel } from "./side-panel";
import { smallDrawings } from "./small-drawings";
import { softwareSite } from "./software-site";
import { stepList } from "./step-list";
import { warmDashboard } from "./warm-dashboard";

/** A new kit is one file and its line here. */
export const DESIGN_KITS = {
  "warm-dashboard": warmDashboard,
  "night-lime": nightLime,
  "colour-blocks": colourBlocks,
  "drawn-site": drawnSite,
  "small-drawings": smallDrawings,
  "photo-market": photoMarket,
  arcade,
  "bright-shop": brightShop,
  "quiet-luxury": quietLuxury,
  "big-buttons": bigButtons,
  "clean-table": cleanTable,
  "loud-poster": loudPoster,
  "front-page": frontPage,
  "step-list": stepList,
  "ribbon-rows": ribbonRows,
  "living-scene": livingScene,
  "photo-names": photoNames,
  "plain-numbers": plainNumbers,
  "software-site": softwareSite,
  "side-panel": sidePanel,
  "friendly-chat": friendlyChat,
  "booking-board": bookingBoard,
  "quiet-page": quietPage,
  "photo-feed": photoFeed,
  invitation,
  "retro-dial": retroDial,
} satisfies Record<string, DesignKit>;
export type DesignKitName = keyof typeof DESIGN_KITS;

/** Names come from a browser and from saved projects, which may outlive a kit. */
export const isDesignKit = (name: unknown): name is DesignKitName => typeof name === "string" && Object.hasOwn(DESIGN_KITS, name);

const KITS = Object.entries(DESIGN_KITS) as [DesignKitName, DesignKit][];
/** Kits that suit nearly any app, for a subject no kit knows. */
const ANY_APP: DesignKitName[] = ["warm-dashboard", "night-lime", "colour-blocks", "small-drawings"];
/** The same for a website whose subject no kit knows. */
const ANY_SITE: DesignKitName[] = ["drawn-site", "software-site"];
/** Looks a user can name that no kit has: the recipes in STYLE_GUIDE cover those. A new kit for one takes its word out here. */
const OTHER_LOOK = /\b(?:minimal(?:ist|istic|ism)?|terminal style|glass(?:morphism|y)?|skeuomorph\w*|material design|swiss|art deco|vaporwave|cyberpunk)\b/i;

/** A public page, not a tool: "website to track my habits" is one of those. */
const LANDING = /\b(?:landing|home) ?page\b/i;
const WEBSITE = /\bweb ?(?:site|page)\b/i;
const TOOL = /\b(?:dashboard|track(?:er|ing)?|admin|manag(?:e|er|ing)|crm)\b/i;
const isSite = (words: string) => asks(words, LANDING) || (asks(words, WEBSITE) && !TOOL.test(words));

const hits = (words: string, pattern: RegExp | undefined) => (pattern ? words.match(pattern)?.length ?? 0 : 0);
const hash = (text: string) => [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7);

/** Groups of kits for these words, best first; a group may be empty, the last never is. */
const fittingKits = (words: string): (readonly DesignKitName[])[] => {
  const site = isSite(words);
  const fitting = site ? KITS.filter(([, { site: fits }]) => fits) : KITS;
  const best = (score: (kit: DesignKit) => number) => {
    const scores = fitting.map(([name, kit]) => ({ name, score: score(kit) }));
    const top = Math.max(...scores.map(({ score: value }) => value));
    return top === 0 ? [] : scores.filter(({ score: value }) => value >= top / 2).map(({ name }) => name);
  };
  // A look the user turns down ("not playful") is no wish for it.
  const asked = best(({ asked: pattern }) => (pattern && asks(words, new RegExp(pattern.source, "i")) ? 1 : 0));
  const suited = best(({ subject }) => hits(words, subject));
  const both = asked.filter((name) => suited.includes(name));
  return [both, asked, suited, site ? ANY_SITE : ANY_APP];
};

/** Every kit, those that fit the words first. */
export const kitsByFit = (words: string) => [...new Set([...fittingKits(words).flat(), ...KITS.map(([name]) => name)])];

/**
 * The one kit for a new app whose user picked none: the look they name, else the subject, else any.
 * Null when they name a look no kit has. `seed` is the project's id, so two
 * projects about the same thing usually differ.
 * shortcut: by chance, not by the user's earlier projects; store the kit on the project if repeats bother people.
 */
export const pickDesignKit = (words: string, seed: string): DesignKitName | null => {
  if (asks(words, OTHER_LOOK)) return null;
  const choice = fittingKits(words).find((names) => names.length > 0)!;
  return choice[hash(seed) % choice.length];
};

/** One of the kit's palettes, so that two bakeries differ in colour too. */
export const kitTheme = ({ themes }: DesignKit, seed: string) => themes[hash(`${seed}:colours`) % themes.length];

/** `share` of `over` laid on `under`, both #RRGGBB. */
const mix = (over: string, under: string, share: number) => {
  const [top, bottom] = [over, under].map((hex) => hex.slice(1).match(/../g)!.map((pair) => parseInt(pair, 16)));
  return `#${top.map((value, index) => Math.round(value * share + bottom[index] * (1 - share)).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
};

/** The starter's token names with the kit's colours. */
export const kitTokens = (theme: KitTheme, mode: "light" | "dark"): Record<string, string> => {
  const [ground, surface, text, quiet, accent, onAccent] = theme[mode] ?? theme.light;
  const soft = mix(text, ground, 0.07);
  const line = mix(text, ground, 0.14);
  const sidebar = mode === "light" ? text : surface;
  // A dark accent would vanish on the dark sidebar: the active item takes the first field there.
  const active = contrastRatio(accent, sidebar) >= 3 ? [accent, onAccent] : [theme.fields[0], "#11110F"];
  return {
    background: ground, foreground: text, card: surface, "card-foreground": text, popover: surface, "popover-foreground": text,
    primary: accent, "primary-foreground": onAccent, secondary: soft, "secondary-foreground": text, muted: soft, "muted-foreground": quiet,
    accent: soft, "accent-foreground": text, border: line, input: line, ring: accent,
    sidebar, "sidebar-foreground": mode === "light" ? ground : text,
    "sidebar-primary": active[0], "sidebar-primary-foreground": active[1],
    "sidebar-accent": mode === "light" ? mix(ground, text, 0.14) : line, "sidebar-accent-foreground": mode === "light" ? ground : text,
    ...Object.fromEntries(theme.fields.map((field, index) => [`field-${index + 1}`, field])), "field-foreground": "#11110F",
  };
};

const block = (selector: string, tokens: Record<string, string>) =>
  `${selector} { ${Object.entries(tokens).map(([name, value]) => `--${name}: ${value};`).join(" ")} }`;

const MODES = {
  one: "No theme switch and no dark mode: this site keeps the :root tokens.",
  both: 'Light and dark: ThemeSwitch in the header with first="system".',
  "dark first": 'Light and dark: ThemeSwitch in the header with first="dark".',
};

const fontLine = (use: string, [name, weights]: [string, number[]]) =>
  `${use} ${name} ${weights.join(", ")} (Vite: @fontsource/${name.toLowerCase().replace(/ /g, "-")})`;

/** Goes with the request: a small model follows what it read last, and the kit stands far above. */
export const designKitNote = (name: DesignKitName | null, seed: string) => {
  if (!name) return "";
  const kit: DesignKit = DESIGN_KITS[name];
  const theme = kitTheme(kit, seed);
  return `The design is decided: <design_kit name="${name}"> in your instructions. Start the theme file with its tokens (ground ${theme.light[0]}, accent ${theme.light[4]}, fields ${theme.fields.join(" ")}) and its font ${kit.fonts.heading[0]}, then build the main screen from its components. List for yourself the things my app is about: every name, text and drawing comes from that list. ${kit.drawings ? "The kit brings the finished drawing: copy its file as it is, places included." : "The kit has no drawings; at each DRAW HERE comment draw those things yourself, outline first, and remove the comment. What you cannot draw well (food, people, animals) becomes a real photo of it or large type on a flat field."} Change the look only where my own words ask for it.`;
};

const HOW_TO_DRAW = ` Every DRAW HERE comment is a place you fill with this app's own things; none may stay empty.
   How to draw: first the outline, one closed dark shape that people name without colour or label (a loaf: long, domed, flat below); then at most 3 details, all inside that outline. Never a blob with a stroke on it.
   Food, people and animals are hard to draw. Use a real photo of that very thing in the same place and size, if you have one that works: from the user, a page you read, or createImage. A random stock photo is none. Without one, set its name in large type on a flat field. `;

/** The prompt section with one kit, "" for none. `request` picks the kit's drawing: pass the project's first one, so that later messages keep it. */
export const designKitSection = (name: DesignKitName | null, seed: string, request = "") => {
  if (!name) return "";
  const kit: DesignKit = DESIGN_KITS[name];
  const { fonts } = kit;
  const drawing = kit.drawings?.find(({ feast }) => !feast || asks(request, feast));
  const theme = kitTheme(kit, seed);
  const dark = theme.dark ? `${block(".dark", kitTokens(theme, "dark"))}\n` : "";
  const names = [...theme.fields.map((_, index) => `field-${index + 1}`), "field-foreground"];
  return `

<design_kit name="${name}">
The design direction of this new app is decided: ${kit.look}. Do not name another one. This replaces choosing a recipe, a colour theme, fonts and a signature from the style guide.
Only the user can change it: where their own words, references or bans, the project's instructions or a Style section in the request set colours, fonts or a look, put theirs in the tokens and keep the structure and care of this code.
1. Write the theme file first: the tokens and fonts below exactly as they are, with a comment that names this kit and what you vary.
2. Build the main screen from the components below, with the app's real names, data and drawings. They were cut from ${kit.sample.about}: use this app's own words.${drawing ? " " : HOW_TO_DRAW}Keep the sizes, spacing, field colours, few boxes and the one corner style: with round buttons, every frame, table and picture is round too. Add the imports; in Next.js a file with state or handlers starts with "use client"${kit.code.includes("<NavLink") ? ", and without react-router NavLink becomes the Link of the project's own router, active by the current path" : ""}. Every grid starts with grid-cols-1. A button with an icon is inline-flex items-center gap-2. At 390px the header holds the name, one icon button and one short button, the h1 stands under it at full width, and a row puts its button under the text.
3. Build the rest in the same manner.

Theme file, over the starter's tokens of the same name (keep the rest, with --chart-1 to --chart-5 set from the fields):
${block(":root", { radius: kit.radius, ...kitTokens(theme, "light") })}
${dark}In @theme inline add ${names.map((token) => `--color-${token}: var(--${token});`).join(" ")}
Fields are flat and always carry text-field-foreground, in both modes.
Fonts: ${fonts.text ? `${fontLine("headings", fonts.heading)} as --font-display; ${fontLine("text", fonts.text)} as --font-sans` : `${fontLine("everything", fonts.heading)} as --font-sans`}.
${MODES[kit.modes ?? "both"]}

${kit.rules.map((rule) => `- ${rule}`).join("\n")}

\`\`\`tsx
${kit.code}${drawing ? `\n\n${drawing.code}` : ""}${kit.modes === undefined || kit.modes === "dark first" ? `\n\n${THEME_SWITCH}` : ""}
\`\`\`
${STYLE_BAN}
</design_kit>`;
};
