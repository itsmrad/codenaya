/**
 * Everything we tell a model about style, in one place: the recipes, the colours
 * and the avoid list. Enhance, the coding agent's system prompt and the swarm
 * helpers all read it, so a change of taste is an edit of this file only.
 */

/** Looks with one concrete line each: colour; type; shape; what to avoid. */
export const STYLE_RECIPES: Record<string, string> = {
  professional: "white or cool-grey paper, ink text, one deep sober accent (petrol, forest, oxblood) used only for actions and status; IBM Plex Sans or Public Sans, tabular numbers; 4-6px radius, 1px borders, dense aligned rows and tables. Avoid playful copy and oversized cards.",
  minimalist: "one off-white or near-black surface, ink text, black or white primary, colour only for state; one typeface in two weights (Instrument Sans, Manrope), size does the hierarchy; hairlines and space instead of boxes. Avoid shadows, cards inside cards and filler.",
  "neo-brutalist": "flat loud fields (yellow, red, lime, raw paper) with black ink; Archivo Black or Space Grotesk 700 set big, with Space Mono; 0 radius, 2-4px black borders, hard offset shadows without blur, pressed states that move. Avoid soft shadows, greys and thin type.",
  editorial: "warm paper, near-black ink, one print colour (brick, bottle green); a real serif for headings (Newsreader, Fraunces, Playfair Display) with a quiet sans; asymmetric columns, rules, big numerals, captions; 0-2px radius. Avoid card grids and icon rows.",
  playful: "white or cream ground, three or four solid friendly colours with fixed jobs (one per category or reward); rounded heavy type (Nunito 800, Baloo 2, Fredoka); chunky buttons with a solid darker bottom edge, progress you can see, earned rewards. Avoid pastel mush and confetti everywhere.",
  "retro pixel": "white or true black, one arcade colour (yellow, green or red) plus sprite colours; Silkscreen or Press Start 2P for labels and numbers only, a plain sans for reading; stepped corners, dot grids, own pixel glyphs from small 8x8 bitmaps drawn by one component (crispEdges). Avoid pixel type in body text and blurred edges.",
  luxury: "ivory or warm black, ink, one muted metal or gem tone in tiny amounts; light high-contrast serif (Cormorant Garamond, Bodoni Moda) with a small spaced sans; 0 radius, wide margins, few elements, large photos. Avoid bright colour, badges and bold weights.",
  technical: "near-black or cool white, one signal colour (amber, green, orange); JetBrains Mono or Geist Mono for data and labels with a grotesk; hairline grid, tables, status lines, shortcuts, 2-4px radius. Avoid decoration that carries no data.",
  organic: "oat, clay, moss and bark tones, dark brown ink; soft humanist type (Figtree, Lora); uneven large radii, hand-drawn line details, slow motion. Avoid pure white, grey and neon.",
};

/** The hard ban: a critical rule of the agent, the first item to avoid, and part of every helper's direction. */
export const STYLE_BAN =
  "NEVER use purple, violet or indigo as a main or accent colour, and NEVER use gradients (backgrounds, text, buttons, borders), glow or blurred colour blobs, unless the user's own words ask for them. Text written by Enhance outside 'In your words' is not the user asking.";

/** The usual machine-made look. Only the user's own words can lift an item. */
export const STYLE_AVOID = [
  STYLE_BAN,
  "glass or frosted cards",
  "one vibrant accent on soft rounded cards with light shadows",
  "three equal feature cards in a row; the same card repeated for everything",
  "an icon in a tinted circle or tinted rounded square",
  "a small pill or badge above the main heading",
  "Inter on grey by habit; every corner rounded the same",
];

const recipeLines = Object.entries(STYLE_RECIPES).map(([name, recipe]) => `- ${name}: ${recipe}`).join("\n");
const avoidLines = STYLE_AVOID.map((item) => `- ${item}`).join("\n");

/** Shared by Enhance and the system prompt. */
export const STYLE_GUIDE = `The user's own words about look, references and bans always win, also over this guide. A named style is followed fully, not toned down. With no style named, do not reach for minimalist by habit: name the look after something real from the subject's world (its objects, places, print) and take colours, type and shapes from there. If the same look would fit any other app, choose again.

Recipes (starting points to adapt to the subject; the fonts and colours are examples, not defaults):
${recipeLines}

Avoid, unless the user asks for it:
${avoidLines}`;

/** What a written design direction holds. */
export const DIRECTION_PARTS =
  "the look by name and why it fits; background, text and one main accent as real colours for light and dark; typeface pair; shape, borders and density; icon style; motion; one signature element that only this product would have; the user's bans, word for word";

/** The heading each swarm helper gets the direction under. */
export const directionSection = (direction: string | undefined) =>
  `## Design direction (binding)\n${direction ? `${direction}\n` : ""}Your pages must look like one product with the others: use the theme's tokens, fonts, radius and shared components as they are in the theme file, and carry the signature element where it fits. Do not add colours, fonts or a look of your own.\n${STYLE_BAN}`;
