import { STYLE_BAN } from "../design-style";
import { asks } from "../inngest/tools/banned-styles";
import { arcade } from "./arcade";
import { brightShop } from "./bright-shop";
import { colourBlocks } from "./colour-blocks";
import { drawnSite } from "./drawn-site";
import type { DesignKit } from "./kit";
import { nightLime } from "./night-lime";
import { photoMarket } from "./photo-market";
import { smallDrawings } from "./small-drawings";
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
} satisfies Record<string, DesignKit>;
export type DesignKitName = keyof typeof DESIGN_KITS;

const KITS = Object.entries(DESIGN_KITS) as [DesignKitName, DesignKit][];
/** Kits that suit nearly any app, for a subject no kit knows. */
const ANY_APP: DesignKitName[] = ["warm-dashboard", "night-lime", "colour-blocks", "small-drawings"];
/** Looks a user can name that no kit has: the recipes in STYLE_GUIDE cover those. A new kit for one takes its word out here. */
const OTHER_LOOK = /\b(?:minimal(?:ist|istic|ism)?|(?:neo-?)?brutalis[tm]|editorial|luxur(?:y|ious)|elegant|terminal style|glass(?:morphism|y)?|skeuomorph\w*|material design|swiss|art deco|vaporwave|cyberpunk|newspaper|magazine style)\b/i;

const hits = (words: string, pattern: RegExp | undefined) => (pattern ? words.match(pattern)?.length ?? 0 : 0);
const hash = (text: string) => [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7);

/**
 * The one kit for a new app: the look the user names, else the subject, else any.
 * Null when they name a look no kit has. `seed` is the project's id, so two
 * projects about the same thing usually differ.
 * shortcut: by chance, not by the user's earlier projects; store the kit on the project if repeats bother people.
 */
export const pickDesignKit = (words: string, seed: string): DesignKitName | null => {
  if (asks(words, OTHER_LOOK)) return null;
  const best = (score: (kit: DesignKit) => number) => {
    const scores = KITS.map(([name, kit]) => ({ name, score: score(kit) }));
    const top = Math.max(...scores.map(({ score: value }) => value));
    return top === 0 ? [] : scores.filter(({ score: value }) => value >= top / 2).map(({ name }) => name);
  };
  // A look the user turns down ("not playful") is no wish for it.
  const asked = best(({ asked: pattern }) => (pattern && asks(words, new RegExp(pattern.source, "i")) ? 1 : 0));
  const suited = best(({ subject }) => hits(words, subject));
  const both = asked.filter((name) => suited.includes(name));
  const choice = [both, asked, suited, ANY_APP].find((names) => names.length > 0)!;
  return choice[hash(seed) % choice.length];
};

/** `share` of `over` laid on `under`, both #RRGGBB. */
const mix = (over: string, under: string, share: number) => {
  const [top, bottom] = [over, under].map((hex) => hex.slice(1).match(/../g)!.map((pair) => parseInt(pair, 16)));
  return `#${top.map((value, index) => Math.round(value * share + bottom[index] * (1 - share)).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
};

/** The starter's token names with the kit's colours. */
export const kitTokens = ({ theme }: DesignKit, mode: "light" | "dark"): Record<string, string> => {
  const [ground, surface, text, quiet, accent, onAccent] = theme[mode];
  const soft = mix(text, ground, 0.07);
  const line = mix(text, ground, 0.14);
  return {
    background: ground, foreground: text, card: surface, "card-foreground": text, popover: surface, "popover-foreground": text,
    primary: accent, "primary-foreground": onAccent, secondary: soft, "secondary-foreground": text, muted: soft, "muted-foreground": quiet,
    accent: soft, "accent-foreground": text, border: line, input: line, ring: accent,
    sidebar: mode === "light" ? text : surface, "sidebar-foreground": mode === "light" ? ground : text,
    "sidebar-primary": accent, "sidebar-primary-foreground": onAccent,
    "sidebar-accent": mode === "light" ? mix(ground, text, 0.14) : line, "sidebar-accent-foreground": mode === "light" ? ground : text,
    ...Object.fromEntries(theme.fields.map((field, index) => [`field-${index + 1}`, field])), "field-foreground": "#11110F",
  };
};

const block = (selector: string, tokens: Record<string, string>) =>
  `${selector} { ${Object.entries(tokens).map(([name, value]) => `--${name}: ${value};`).join(" ")} }`;

const fontLine = (use: string, [name, weights]: [string, number[]]) =>
  `${use} ${name} ${weights.join(", ")} (Vite: @fontsource/${name.toLowerCase().replace(/ /g, "-")})`;

/** The prompt section with one kit, "" for none. */
export const designKitSection = (name: DesignKitName | null) => {
  if (!name) return "";
  const kit: DesignKit = DESIGN_KITS[name];
  const { fonts } = kit;
  const names = [...kit.theme.fields.map((_, index) => `field-${index + 1}`), "field-foreground"];
  return `

<design_kit name="${name}">
The starting design for this new app, as real code: ${kit.look}.
The user's own words, colours, references and bans, the project's instructions and a Style section in the request win over every line here. Where they set colours, fonts or a look, put theirs in the tokens and keep only the structure and care of this code. If the kit does not suit the request, leave it and follow the style guide.
Write the theme first, then the components below with the app's real names, data and drawings in place of the sample ones, then the rest of the app in the same manner. Copy the sizes, spacing and few boxes exactly; never copy the sample's subject. Add the imports.

Theme file, over the starter's tokens of the same name (keep the rest, with --chart-1 to --chart-5 set from the fields):
${block(":root", { radius: kit.radius, ...kitTokens(kit, "light") })}
${block(".dark", kitTokens(kit, "dark"))}
In @theme inline add ${names.map((token) => `--color-${token}: var(--${token});`).join(" ")}
Fields are flat areas and always carry text-field-foreground, in both modes.
Fonts: ${fonts.text ? `${fontLine("headings", fonts.heading)} as --font-display; ${fontLine("text", fonts.text)} as --font-sans` : `${fontLine("everything", fonts.heading)} as --font-sans`}.
Light/dark toggle in the header, saved in localStorage; a first visit ${kit.firstMode === "dark" ? "starts dark" : "follows the system"}.

${kit.rules.map((rule) => `- ${rule}`).join("\n")}

\`\`\`tsx
${kit.code}
\`\`\`
${STYLE_BAN}
</design_kit>`;
};
