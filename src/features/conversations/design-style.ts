/**
 * Everything we tell a model about style, in one place: the recipes, the colours
 * and the avoid list. Enhance, the coding agent's system prompt and the swarm
 * helpers all read it, so a change of taste is an edit of this file only.
 */

/** Looks with one concrete line each: colour; type; shape; what to avoid. */
export const STYLE_RECIPES: Record<string, string> = {
  professional: "warm paper or near-black ground, borderless surfaces with 16-22px corners, 20px gaps and 26px padding; a modern grotesk (Onest, Bricolage Grotesque, Schibsted Grotesk) with tabular numbers. The headline and one flat colour field say what needs doing today; under it people or tasks as roomy rows, each with a plain reason and one action, only the most urgent filled with the accent; one progress ring and one simple bar chart with today marked; status in words. Avoid cool grey, mono labels and dense small tables.",
  "colour block": "white or near-black ground, one screen-wide picture of the data made of flat blocks (coral, yellow, lime, pink) sized by amount, near-black text on them; one grotesk or rounded heavy face, headline 56-76px; 20-34px corners on blocks, pill or 15px buttons, no borders or shadows; the rest is plain rows with hairlines. Avoid boxing the rows too.",
  illustrated: "for sites: one big scene from the subject, drawn as flat SVG shapes in 4-5 colours, fills the first screen edge to edge and the main action (book, order, find) sits on it; a characterful serif or display face at 72-104px (Young Serif, Gabarito); below it wide ruled rows, not cards. Avoid small spot drawings beside the text.",
  marketplace: "white or warm ground, photos carry the colour and one accent the actions; round friendly sans (Figtree, Gabarito) at 15-17px; one large pill search bar, a scrolling category row with own small drawings, big photos with 16-20px corners and plain text under them (place, one fact, price), a map beside the list with prices as pins. Avoid boxes around listings, badges on every photo and fake ratings.",
  minimalist: "one off-white or near-black surface, ink text, black or white primary, colour only for state; one typeface in two weights (Instrument Sans, Manrope), size does the hierarchy; hairlines and space instead of boxes. Avoid shadows, cards inside cards and filler.",
  "neo-brutalist": "flat loud fields (yellow, red, lime, raw paper) with black ink; Archivo Black or Space Grotesk 700 set big, with Space Mono; 0 radius, 2-4px black borders, hard offset shadows without blur, pressed states that move. Avoid soft shadows, greys and thin type.",
  editorial: "warm paper, near-black ink, one print colour (brick, bottle green); a real serif for headings (Newsreader, Fraunces, Playfair Display) with a quiet sans; asymmetric columns, rules, big numerals, captions; 0-2px radius. Avoid card grids and icon rows.",
  playful: "white or cream ground, three or four solid friendly colours with fixed jobs (one per category or reward); rounded heavy type (Nunito 800, Baloo 2, Fredoka); chunky buttons with a solid darker bottom edge, progress you can see, earned rewards. Avoid pastel mush and confetti everywhere.",
  "retro pixel": "white or true black, one arcade colour (yellow, green or red) plus sprite colours; Silkscreen or Press Start 2P for labels and numbers only, a plain sans for reading; stepped corners, dot grids, own pixel glyphs from small 8x8 bitmaps drawn by one component (crispEdges). Avoid pixel type in body text and blurred edges.",
  luxury: "ivory or warm black, ink, one muted metal or gem tone in tiny amounts; light high-contrast serif (Cormorant Garamond, Bodoni Moda) with a small spaced sans; 0 radius, wide margins, few elements, large photos. Avoid bright colour, badges and bold weights.",
  technical: "near-black or cool white, one signal colour (amber, green, orange); JetBrains Mono or Geist Mono for data and labels with a grotesk; hairline grid, tables, status lines, shortcuts, 2-4px radius. Avoid decoration that carries no data.",
  organic: "oat, clay, moss and bark tones, dark brown ink; soft humanist type (Figtree, Lora); uneven large radii, hand-drawn line details, slow motion. Avoid pure white, grey and neon.",
};

/** Ground, surface, text, quiet text, accent, text on accent. */
type Palette = readonly [string, string, string, string, string, string];

/** `fields` are helper colours for flat areas and charts, always under near-black text. */
export type StyleTheme = { fits: string; light: Palette; dark: Palette; fields: readonly string[] };

/** Ready colours. */
export const STYLE_THEMES = {
  daybreak: {
    fits: "mornings, care, home, craft",
    light: ["#FBF6EC", "#FFFFFF", "#1D1A16", "#655D52", "#CF3A08", "#FFFFFF"],
    dark: ["#17130F", "#251F19", "#FBF6EC", "#B5AA9B", "#FF7A4D", "#1D0A02"],
    fields: ["#FFCB3D", "#2F8F5B", "#F1DFCB"],
  },
  "night lime": {
    fits: "sport, music, tools, data",
    light: ["#F5F6EF", "#FFFFFF", "#141611", "#5B6053", "#141611", "#C9F23C"],
    dark: ["#0B0C0A", "#171915", "#F3F5EE", "#A3A89B", "#C9F23C", "#0B0C0A"],
    fields: ["#C9F23C", "#FF7A59", "#5CC8FF"],
  },
  raspberry: {
    fits: "food, beauty, dating, gifts",
    light: ["#FFF4EE", "#FFFFFF", "#2B0E14", "#77515A", "#C5133F", "#FFFFFF"],
    dark: ["#24090F", "#381018", "#FFEDE8", "#DDAFB5", "#FFB2BD", "#3A0913"],
    fields: ["#FFB02E", "#FF8A6B", "#C8D96F"],
  },
  "paint box": {
    fits: "money, planning, learning, anything with categories",
    light: ["#FFFFFF", "#F4F3F0", "#11110F", "#5D5B55", "#11110F", "#FFFFFF"],
    dark: ["#0D0D0C", "#1B1B19", "#F6F5F0", "#A6A49B", "#F6F5F0", "#11110F"],
    fields: ["#FF6A45", "#FFD21A", "#C7EE4B", "#FFB3C6", "#9ADCF2"],
  },
  "night pine": {
    fits: "travel, outdoors, evenings, places to stay",
    light: ["#FBF1D9", "#FFFAEC", "#12261E", "#4C5B50", "#12332A", "#F7CF5E"],
    dark: ["#12332A", "#1D4A3C", "#FBF1D9", "#DDE3CE", "#FF7F5C", "#2A0D05"],
    fields: ["#F7CF5E", "#FF7F5C", "#A9CDA0"],
  },
  garden: {
    fits: "health, growth, nature, community",
    light: ["#F8F5E8", "#FFFFFF", "#18201A", "#58614F", "#1F6B3A", "#FFFFFF"],
    dark: ["#10160F", "#1B231A", "#F1F4E6", "#A9B29F", "#8FD66B", "#0E1A0A"],
    fields: ["#F4B63F", "#F28C6A", "#CFE3A8"],
  },
} satisfies Record<string, StyleTheme>;

/** The hard ban: a critical rule of the agent, the first item to avoid, and part of every helper's direction. */
export const STYLE_BAN =
  "NEVER use purple, violet or indigo as a main or accent colour, and NEVER use gradients (backgrounds, text, buttons, borders), glow or blurred colour blobs, unless the user's own words ask for them. Text written by Enhance outside 'In your words' is not the user asking.";

/** The usual machine-made look. Only the user's own words can lift an item. */
export const STYLE_AVOID = [
  STYLE_BAN,
  "glass or frosted cards",
  "every block the same white rounded card with a pale shadow and stock icons",
  "equal feature or number cards in a row; the same card repeated for everything",
  "blue as the main colour; one hue tinting ground, text and accent alike (teal on mint)",
  "sparkle and magic wand icons",
  "an icon in a tinted circle or tinted rounded square",
  "a small pill or badge above the main heading",
  "Inter on grey by habit; every corner rounded the same",
];

const recipeLines = Object.entries(STYLE_RECIPES).map(([name, recipe]) => `- ${name}: ${recipe}`).join("\n");
const themeLines = Object.entries(STYLE_THEMES)
  .map(([name, { fits, light, dark, fields }]) => `- ${name} (${fits}): light ${light.join(" ")}; dark ${dark.join(" ")}; fields ${fields.join(" ")}`)
  .join("\n");
const avoidLines = STYLE_AVOID.map((item) => `- ${item}`).join("\n");

/** Shared by Enhance and the system prompt. */
export const STYLE_GUIDE = `The user's own words about look, references and bans always win, also over this guide. A named style is followed fully, not toned down. With no style named, do not reach for minimalist by habit: name the look after something real from the subject's world (its objects, places, print) and take colours, type and shapes from there. If the same look would fit any other app, choose again.

Recipes (starting points to adapt to the subject; the fonts and colours are examples, not defaults):
${recipeLines}

Colour themes, for when the user names no colour. Choose by subject, never by habit or list order; when two fit, take the less expected one, or make your own as strong. Order: ground, surface, text, quiet text, accent, text on accent; fields are flat areas and chart colours with near-black text.
${themeLines}

In every look:
- One signature idea per app, large on the first screen. Few boxes: content sits on the ground, a flat colour field marks what matters most.
- The headline is large and tight and says how things stand ("You kept $430 this month"), not the page's name. No text under 14px.
- Draw the subject's own things (a teapot, a bus, a running shoe) as simple flat SVG shapes; stock icons only for plain controls.
- Unasked extras: a light/dark toggle; the add control in place, where the new item will appear; every sidebar collapses and remembers it.
- "Like <brand>" means its structure and feel, with own colours, own name and one idea of its own.
- On a 390px phone nothing scrolls sideways, the brand is never clipped and button labels never wrap. Headlines use text-wrap: balance. Disabled controls stay readable; selects and time fields leave room for their arrow.

Avoid, unless the user asks for it:
${avoidLines}`;

/** What a written design direction holds. */
export const DIRECTION_PARTS =
  "the look by name and why it fits; background, text and one main accent as real colours for light and dark; typeface pair; shape, borders and density; icon style; motion; one signature element that only this product would have; the user's bans, word for word";

/** The heading each swarm helper gets the direction under. */
export const directionSection = (direction: string | undefined) =>
  `## Design direction (binding)\n${direction ? `${direction}\n` : ""}Your pages must look like one product with the others: use the theme's tokens, fonts, radius and shared components as they are in the theme file, and carry the signature element where it fits. Do not add colours, fonts or a look of your own.\n${STYLE_BAN}`;
