import { contrastRatio } from "@/features/projects/theme";

import { STYLE_BAN } from "../design-style";
import { asks, isPurple } from "../inngest/tools/banned-styles";
import { arcade } from "./arcade";
import { bigButtons } from "./big-buttons";
import { bookingBoard } from "./booking-board";
import { brightShop } from "./bright-shop";
import { calmStep } from "./calm-step";
import { cleanTable } from "./clean-table";
import { colourBlocks } from "./colour-blocks";
import { coloursInWords, wantsSoft, type Colours } from "./colour-words";
import { drawnSite } from "./drawn-site";
import { codeInStyle, cssOf, facesOut, radiusOf, rulesInStyle, styleLines } from "./dress";
import { friendlyChat } from "./friendly-chat";
import { frontPage } from "./front-page";
import { invitation } from "./invitation";
import { THEME_SWITCH, type DesignKit, type KitTheme } from "./kit";
import { largePrint } from "./large-print";
import { livingScene } from "./living-scene";
import { loudPoster } from "./loud-poster";
import { nightLime } from "./night-lime";
import { FIELD_TEXT, paletteFrom } from "./palette";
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
import { soberSite } from "./sober-site";
import { actionTiles } from "./action-tiles";
import { dayProgramme } from "./day-programme";
import { fixedSide } from "./fixed-side";
import { priceBoard } from "./price-board";
import { softwareSite } from "./software-site";
import { stepList } from "./step-list";
import { stickerBook } from "./sticker-book";
import { FONT_PAIRS, isSite, type Style } from "./style";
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
  "sticker-book": stickerBook,
  "calm-step": calmStep,
  "large-print": largePrint,
  "sober-site": soberSite,
  "price-board": priceBoard,
  "fixed-side": fixedSide,
  "day-programme": dayProgramme,
  "action-tiles": actionTiles,
} satisfies Record<string, DesignKit>;
export type DesignKitName = keyof typeof DESIGN_KITS;

/** Names come from a browser and from saved projects, which may outlive a kit. */
export const isDesignKit = (name: unknown): name is DesignKitName => typeof name === "string" && Object.hasOwn(DESIGN_KITS, name);

const KITS = Object.entries(DESIGN_KITS) as [DesignKitName, DesignKit][];
/** Kits that suit nearly any app, for a subject no kit knows. */
const ANY_APP: DesignKitName[] = ["warm-dashboard", "night-lime", "colour-blocks", "small-drawings"];
/** The same for somebody who wants it quiet for the eyes. */
const ANY_SOFT: DesignKitName[] = ["small-drawings", "calm-step", "warm-dashboard"];
/** The same for a website whose subject no kit knows. */
const ANY_SITE: DesignKitName[] = ["drawn-site", "software-site"];
/** Looks a user can name that no kit has: the recipes in STYLE_GUIDE cover those. A new kit for one takes its word out here. */
const OTHER_LOOK = /\b(?:minimal(?:ist|istic|ism)?|terminal style|glass(?:morphism|y)?|skeuomorph\w*|material design|swiss|art deco|vaporwave|cyberpunk)\b/i;

/** A journal with a wish for how it feels is no plain white page. */
const FEELING = /\b(?:cute|cos[yi]e?|cozy|warm|happy|dreamy|sweet|romantic|playful|colou?rful|fun|magical|pretty(?! (?:much|simple|basic|plain|clean|minimal))|beautiful|lovely)\b/i;

const hits = (words: string, pattern: RegExp | undefined) => (pattern ? words.match(pattern)?.length ?? 0 : 0);
const hash = (text: string) => [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7);

/** Groups of kits for these words, best first; a group may be empty, the last never is. */
const fittingKits = (words: string): (readonly DesignKitName[])[] => {
  const site = isSite(words);
  const soft = wantsSoft(words);
  const fitting = KITS.filter(([, { site: fits }]) => (site ? fits : fits !== "only"));
  const best = (score: (kit: DesignKit) => number) => {
    const scores = fitting.map(([name, kit]) => ({ name, score: score(kit) }));
    const top = Math.max(...scores.map(({ score: value }) => value));
    return top === 0 ? [] : scores.filter(({ score: value }) => value >= top / 2).map(({ name }) => name);
  };
  // A look the user turns down ("not playful") is no wish for it.
  const asked = best(({ asked: pattern }) => (pattern && asks(words, new RegExp(pattern.source, "i")) ? 1 : 0));
  const felt = soft || FEELING.test(words) || coloursInWords(words) !== null;
  const suited = best(({ subject }) => hits(words, subject)).filter((name) => !(felt && name === "quiet-page"));
  const both = asked.filter((name) => suited.includes(name));
  return [both, asked, suited, site ? ANY_SITE : soft ? ANY_SOFT : ANY_APP];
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

/** What an app is built from: a style composed for this person, or a kit somebody picked by hand. */
export type Look = Style | DesignKitName;
const partsOf = (look: Look) => {
  const style = typeof look === "string" ? null : look;
  const name = typeof look === "string" ? look : look.kit;
  const kit: DesignKit = DESIGN_KITS[name];
  return { name, kit, style, fonts: style ? FONT_PAIRS[style.fonts] : kit.fonts };
};

/** The theme in the colours the user named, else in those of the style, else one of the kit's own. `named`: they asked for them. */
const themeFor = (look: Look, seed: string, request: string, colours: Colours | null | undefined): { theme: KitTheme; named: boolean; composed: boolean } => {
  const { kit, style } = partsOf(look);
  const wish = colours === undefined ? coloursInWords(request) : colours;
  // Purple comes from people, never from a model's habit.
  const from = wish ?? style?.colours;
  if (!from || (!wish && isPurple(from.main))) return { theme: kitTheme(kit, seed), named: false, composed: false };
  const theme = paletteFrom(from.main, from.strength, !wish && from.second && isPurple(from.second) ? undefined : from.second);
  const count = kit.themes[0].fields.length;
  return { theme: { ...theme, fields: theme.fields.slice(0, count), dimFields: theme.dimFields?.slice(0, count) }, named: Boolean(wish), composed: true };
};

const DARK_LOOK = /\b(?:(?:dark|night) (?:mode|theme|ui|look|design|background|app|website)|black (?:background|theme|page))\b/i;
const LIGHT_LOOK = /\b(?:light|white|bright) (?:mode|theme|background|look|design|ui|page)\b/i;
/** The mode their words ask for; null leaves it to the kit. */
const firstMode = (theme: KitTheme, request: string) =>
  asks(request, DARK_LOOK) ? "dark" : theme.first ?? (asks(request, LIGHT_LOOK) || wantsSoft(request) ? "light" : null);

/** What a kit says about its own colours, for a theme in the user's: they would undo it. */
const OWN_COLOURS: [RegExp, string][] = [
  // Words of the look and the rules.
  [/, near-black ground/g, ""], [/: near-black ground/g, ": plain ground"], [/a warm near-black page/g, "a plain page"], [/ in near-black or white/g, ""], [/off-white or soft black/g, "one pale tone"],
  [/ in plain black and white/g, ""], [/\bdeep coloured/g, "coloured"], [/dark sidebar/g, "folding sidebar"], [/one dark band/g, "one coloured band"], [/a dark bar/g, "a coloured bar"], [/a dark floor/g, "a floor"], [/a darker block/g, "a quiet block"],
  [/Always the dark ground \(wrap it in className="dark"\), the sections below stand on the light one\./g, "It stands on the same ground as the sections below."], [/ For a daytime subject use the light ground in the first screen\./g, ""],
  [/one loud flat ground/g, "one flat ground"], [/one enormous black word, thick black lines/g, "one enormous word, thick lines"], [/blocks in red, pink and green/g, "blocks in the field colours"], [/always black/g, "always in the text colour"], [/Black bands/g, "Bands in the accent"],
  [/The largest is ink, the others/g, "The largest is bg-primary, the others"], [/an ink pill/g, "a bg-primary pill"], [/in one strong colour/g, "in one colour"], [/almost no colour/g, "one colour, sparingly"], [/ \(coral\)/g, ""],
  [/a (?:large )?white (page|business page|sheet|thread)/g, "a plain $1"], [/large white sheet/g, "large plain sheet"], [/\bbright (?=field|accent|colour|round|subject|scene)|(?<=flat )bright /g, ""],
  // A field is a ground: as text it is too pale on the page.
  [/, the second in the field-1 colour/g, ""], [/(?<![\w-])text-field-\d/g, "underline decoration-[0.06em] underline-offset-[0.1em]"],
  // Classes: ink fields take the accent, and a gentle accent is no text colour.
  [/bg-field-foreground(?=[^"]*text-white)/g, "bg-primary"], [/(?<=bg-primary[^"]*)text-white(?!\/)|text-white\/80/g, "text-primary-foreground"], [/(?<=bg-foreground[^"]*)text-card(?!-)/g, "text-primary-foreground"],
  [/(?<=bg-foreground[^"]*)text-background/g, "text-primary-foreground"], [/bg-foreground(?![-/])/g, "bg-primary"], [/className="dark /g, 'className="'],
  [/aria-pressed:text-primary(?!-)(?<!bg-primary-foreground[^"]*)/g, "aria-pressed:text-foreground aria-pressed:underline"], [/(?<!bg-primary-foreground[^"]*)(?<![\w-])text-primary(?!-)/g, "text-foreground"],
];
const inTheirColours = (text: string) => OWN_COLOURS.reduce((result, [from, to]) => result.replace(from, to), text);

/** `share` of `over` laid on `under`, both #RRGGBB. */
const mix = (over: string, under: string, share: number) => {
  const [top, bottom] = [over, under].map((hex) => hex.slice(1).match(/../g)!.map((pair) => parseInt(pair, 16)));
  return `#${top.map((value, index) => Math.round(value * share + bottom[index] * (1 - share)).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
};

/** The border of a form field: as quiet as it can be at 3:1 on every ground it stands on. */
const seen = (text: string, grounds: string[]) => {
  let share = 0.3;
  while (share < 1 && grounds.some((ground) => contrastRatio(mix(text, grounds[0], share), ground) < 3)) share += 0.02;
  return mix(text, grounds[0], share);
};

/** The starter's token names with the kit's colours. */
export const kitTokens = (theme: KitTheme, mode: "light" | "dark"): Record<string, string> => {
  const [ground, surface, text, quiet, accent, onAccent] = theme[mode] ?? theme.light;
  const soft = mix(text, ground, 0.07);
  const line = mix(text, ground, 0.14);
  const inkSidebar = mode === "light" && !theme.soft;
  const sidebar = inkSidebar ? text : surface;
  const fields = (mode === "dark" && theme.dimFields) || theme.fields;
  // A dark accent would vanish on the dark sidebar: the active item takes the first field there.
  const active = theme.soft || contrastRatio(accent, sidebar) >= 3 ? [accent, onAccent] : [fields[0], FIELD_TEXT];
  return {
    background: ground, foreground: text, card: surface, "card-foreground": text, popover: surface, "popover-foreground": text,
    primary: accent, "primary-foreground": onAccent, secondary: soft, "secondary-foreground": text, muted: soft, "muted-foreground": quiet,
    accent: soft, "accent-foreground": text, border: line, input: seen(text, [ground, surface]), ring: contrastRatio(accent, ground) >= 3 ? accent : quiet,
    sidebar, "sidebar-foreground": inkSidebar ? ground : text,
    "sidebar-primary": active[0], "sidebar-primary-foreground": active[1],
    "sidebar-accent": inkSidebar ? mix(ground, text, 0.14) : theme.soft ? soft : line, "sidebar-accent-foreground": inkSidebar ? ground : text,
    ...Object.fromEntries(fields.map((field, index) => [`field-${index + 1}`, field])), "field-foreground": FIELD_TEXT,
  };
};

const block = (selector: string, tokens: Record<string, string>) =>
  `${selector} { ${Object.entries(tokens).map(([name, value]) => `--${name}: ${value};`).join(" ")} }`;

const modeLine = (modes: DesignKit["modes"], first: "light" | "dark" | null) => modes === "one"
  ? "No theme switch and no dark mode: this site keeps the :root tokens."
  : `Light and dark: ThemeSwitch in the header with first="${first ?? (modes === "dark first" ? "dark" : "system")}".`;

const fontLine = (use: string, [name, weights]: [string, number[]]) =>
  `${use} ${name} ${weights.join(", ")} (Vite: @fontsource/${name.toLowerCase().replace(/ /g, "-")})`;

/** The palette they see first. */
const opening = (kit: DesignKit, theme: KitTheme, request: string) => (firstMode(theme, request) === "dark" && theme.dark) || theme.light;

/** The palette a new app opens in, for a picture of it beside the run. */
export const openingPalette = (look: Look, seed: string, request: string, colours?: Colours | null) => {
  const { kit } = partsOf(look);
  const { theme } = themeFor(look, seed, request, colours);
  const first = firstMode(theme, request) ?? (kit.modes === "dark first" ? "dark" : "light");
  return (first === "dark" && theme.dark) || theme.light;
};

/** Why the tokens stay: without it a model puts the kit's or the style guide's colours back. */
const COLOURS_ASKED = ({ soft }: KitTheme) => `
The tokens below already hold the colours of the user's first message, checked for contrast: use them exactly, also where the style guide would avoid such a colour or a ban below names it. A later message that asks for other colours replaces them.${soft ? " They want it soft: large areas take the pale tokens, primary is a gentle tone and never text, nothing is deep, near-black or glaring." : ""}`;

/**
 * Goes with the request: a small model follows what it read last, and the kit stands far above.
 * `request` and `colours` as in `designKitSection`.
 */
export const designKitNote = (look: Look | null, seed: string, request = "", colours?: Colours | null) => {
  if (!look) return "";
  const { name, kit, style, fonts } = partsOf(look);
  const { theme, named } = themeFor(look, seed, request, colours);
  const [ground, , , , accent] = opening(kit, theme, request);
  return `The design is decided: ${style ? `"${style.name}", ` : ""}<design_kit name="${name}"> in your instructions. Start the theme file with its tokens (ground ${ground}, accent ${accent}, fields ${theme.fields.join(" ")}) and its font ${fonts.heading[0]}, then build the main screen from its components. List for yourself the things my app is about: every name, text, drawing, number and button comes from that list, not from what the kit was cut from (a recipe book has no word count and no Focus button). ${kit.drawings ? "The kit brings the finished drawing: copy its file as it is, places included." : style ? "At each DRAW HERE comment draw them yourself, outline first, or use a real photo or large type." : "The kit has no drawings; at each DRAW HERE comment draw those things yourself, outline first, and remove the comment. What you cannot draw well (food, people, animals) becomes a real photo of it or large type on a flat field."} Change the look only where my own words ask for it.${named ? ` These are the colours I asked for${theme.soft ? ", soft on the eyes: every large area stays pale, nothing deep or near-black" : ""}.` : ""}`;
};

const HOW_TO_DRAW = ` Fill every DRAW HERE comment. The first screen shows one to three things, air around each, none cut off.
   How to draw: first the outline, one closed dark shape that people name without colour or label; then at most 3 details, all inside that outline.
   Food, people and animals are hard to draw. Use a real photo of that very thing in its place, if you have one (the user's, or createImage). Without one, set its name in large type on a flat field. `;

/**
 * The prompt section with one kit, "" for none. `look` is a style composed for the person, or a kit. `request` picks the kit's drawing: pass the project's first one, so that
 * later messages keep it. `colours` are the ones the user means, null when somebody read the request and found none;
 * left out, they are read from the request's words.
 */
export const designKitSection = (look: Look | null, seed: string, request = "", colours?: Colours | null) => {
  if (!look) return "";
  const { name, kit, style, fonts } = partsOf(look);
  const drawing = kit.drawings?.find(({ feast }) => !feast || asks(request, feast));
  const { theme, named, composed } = themeFor(look, seed, request, colours);
  const first = firstMode(theme, request);
  const own = composed ? inTheirColours : (text: string) => text;
  const shaped = (code: string) => (style ? codeInStyle(code, style) : code);
  // A site with one look opens in it; the dark tokens some of these have are for one part of the page.
  const root = kit.modes === "one" && first === "dark" && theme.dark ? "dark" : "light";
  const dark = theme.dark && !(composed && kit.modes === "one") ? `${block(".dark", kitTokens(theme, "dark"))}\n` : "";
  const names = [...theme.fields.map((_, index) => `field-${index + 1}`), "field-foreground"];
  return `

<design_kit name="${name}">
The design direction of this new app is decided: ${style ? `"${style.name}", on this frame: ` : ""}${own(style ? facesOut(kit.look.replace(/^[^:]+: /, "")) : kit.look)}. ${style ? "It replaces the style guide." : "It replaces the style guide's recipe, colour theme, fonts and signature."}
Only the user can change it: where their own words, references or bans, the project's instructions or a Style section in the request set colours, fonts or a look, put theirs in the tokens and keep this code's structure.${named ? COLOURS_ASKED(theme) : ""}${style ? `\n${styleLines(style)}` : ""}
1. Theme file first: tokens and fonts exactly as below, with a comment naming this ${style ? "style" : "kit and what you vary"}.
2. Build the main screen from the components below (cut from ${kit.sample.about}) with this app's own words, data and drawings. Leave out what this subject has no use for, even if named below.${drawing ? " " : HOW_TO_DRAW}${style ? "Keep sizes, field colours and few boxes." : "Keep sizes, spacing, field colours, few boxes and one corner style: with round buttons, every frame, table and picture is round."} Add the imports; in Next.js a file with state or handlers starts with "use client"${kit.code.includes("<NavLink") ? ", and without react-router NavLink becomes the Link of the project's own router, active by the current path" : ""}. Every grid starts with grid-cols-1. Icon buttons are inline-flex items-center gap-2. What people can place starts in empty space, never on words, at 390px and 1440px. At 390px the header holds the whole name, one icon and one short button; the h1 stands below at full width, 32px clear of what is above, a row's button under its text. No large e-mail address.
3. Build the rest the same way.

Theme file, over the starter's tokens (keep the rest, --chart-1 to --chart-5 from the fields):
${block(":root", { radius: style ? radiusOf(style) : kit.radius, ...kitTokens(theme, root) })}
${dark}In @theme inline add ${names.map((token) => `--color-${token}: var(--${token});`).join(" ")}
Fields are flat, with text-field-foreground in both modes.
Fonts: ${fonts.text ? `${fontLine("headings", fonts.heading)} as --font-display; ${fontLine("text", fonts.text)} as --font-sans` : `${fontLine("everything", fonts.heading)} as --font-sans`}.${style ? `\n${cssOf(style)}` : ""}
${modeLine(kit.modes, first)}

${(style ? rulesInStyle(kit.rules, style).map(facesOut) : kit.rules).map((rule) => `- ${own(rule)}`).join("\n")}

\`\`\`tsx
${shaped(own(kit.code))}${drawing ? `\n\n${drawing.code}` : ""}${kit.modes === undefined || kit.modes === "dark first" ? `\n\n${shaped(THEME_SWITCH)}` : ""}
\`\`\`
${STYLE_BAN}
</design_kit>`;
};
