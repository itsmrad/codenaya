/**
 * Everything we tell a model about style, in one place: the recipes, the colours
 * and the avoid list. Enhance, the coding agent's system prompt and the swarm
 * helpers all read it, so a change of taste is an edit of this file only.
 */

/** Looks with one concrete line each: colour; type; shape; what to avoid. */
export const STYLE_RECIPES: Record<string, string> = {
  professional: "warm paper or near-black ground, borderless surfaces with 16-22px corners, a modern grotesk (Onest, Bricolage Grotesque, Schibsted Grotesk) with tabular numbers. Headline and one flat colour field say what needs doing today; under them people or tasks as rows, each with a plain reason and one action, only the most urgent filled with the accent; one progress ring, one simple bar chart; status in words. Roomy for care and office work, compact for developers and operators. Avoid cool grey and mono labels.",
  "colour block": "white or near-black ground, the data as one wide wall of flat blocks (coral, yellow, lime, pink) sized by amount; one grotesk or rounded heavy face, headline 56-76px; 20-34px corners on blocks, pill or 15px buttons, no borders or shadows; the rest is plain rows with hairlines. Avoid boxing the rows too.",
  illustrated: "for sites: one big scene from the subject, drawn as flat SVG shapes in 4-5 colours, fills the first screen, the main action (book, order) sits on it; a characterful serif or display face at 72-104px (Young Serif, Gabarito); below it wide ruled rows, not cards. Avoid small spot drawings beside the text.",
  marketplace: "white or warm ground, photos carry the colour; round friendly sans (Figtree, Gabarito) at 15-17px; one large pill search bar, a category row with own small drawings, big photos with 16-20px corners and plain text under them (place, one fact, price), a map beside the list with prices as pins. Avoid boxed listings, badges on photos and fake ratings.",
  minimalist: "one off-white or near-black surface, ink text, black or white primary, colour only for state; one typeface in two weights (Instrument Sans, Manrope), size does the hierarchy; hairlines and space instead of boxes. Avoid shadows, cards inside cards and filler.",
  "neo-brutalist": "flat loud fields (yellow, red, lime, raw paper) with black ink; Archivo Black or Space Grotesk 700 set big, with Space Mono; 0 radius, 2-4px black borders, hard offset shadows without blur, pressed states that move. Avoid soft shadows, greys and thin type.",
  editorial: "warm paper, near-black ink, one print colour (brick, bottle green); a real serif for headings (Newsreader, Fraunces, Playfair Display) with a quiet sans; asymmetric columns, rules, big numerals, captions; 0-2px radius. Avoid card grids and icon rows.",
  playful: "white or cream ground, three or four solid friendly colours with fixed jobs (one per category or reward); rounded heavy type (Nunito 800, Baloo 2, Fredoka); chunky buttons with a solid darker bottom edge, progress you can see, earned rewards. Avoid pastel mush and confetti everywhere.",
  cute: "soft pastel paper, rounded heavy type (Grandstander, Nunito), sheets held with tape, stickers with a white edge that people place themselves, one friendly animal; here decoration is the point. Avoid one cute corner in a plain app.",
  calm: "dim warm tones, one thing at a time, large quiet type (Literata), slow movement, kind words. Avoid scores, red numbers and urgency.",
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
    fits: "mornings, health, home, craft",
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
    fits: "travel, nature, evenings, places to stay",
    light: ["#FBF1D9", "#FFFAEC", "#12261E", "#4C5B50", "#12332A", "#F7CF5E"],
    dark: ["#12332A", "#1D4A3C", "#FBF1D9", "#DDE3CE", "#FF7F5C", "#2A0D05"],
    fields: ["#F7CF5E", "#FF7F5C", "#A9CDA0"],
  },
} satisfies Record<string, StyleTheme>;

/** The hard ban: a critical rule of the agent, the first item to avoid, and part of every helper's direction. */
export const STYLE_BAN =
  "NEVER use purple, violet or indigo as a main or accent colour, and NEVER use gradients (backgrounds, text, buttons, borders), glow or blurred colour blobs, unless the user's own words ask for them. Text written by Enhance outside 'In your words' is not the user asking.";

/** Choices of a look: a style composed for the user may make them, a model by habit may not. */
const LOOKS_BY_HABIT = [
  "glass or frosted cards",
  "blue as the main colour; a green accent on cream; one hue tinting ground, text and accent alike",
  "Inter on grey by habit; every corner rounded the same",
];
/** The usual machine-made look. Only the user's own words can lift an item. */
export const STYLE_AVOID = [
  STYLE_BAN,
  "every block the same white rounded card with a pale shadow and stock icons",
  "equal feature or number cards in a row; the same card repeated for everything",
  "sparkle and magic wand icons",
  "an icon in a tinted circle or tinted rounded square",
  "a small pill or badge above the main heading",
];

const recipeLines = Object.entries(STYLE_RECIPES).map(([name, recipe]) => `- ${name}: ${recipe}`).join("\n");
const themeLines = Object.entries(STYLE_THEMES)
  .map(([name, { fits, light, dark, fields }]) => `- ${name} (${fits}): light ${light.join(" ")}; dark ${dark.join(" ")}; fields ${fields.join(" ")}`)
  .join("\n");
const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");

const guide = (choosing: string, avoid: string[]) => `The user's own words about look, references and bans always win, also over this guide.${choosing}

In every look:
- Clear before clever: a newcomer sees at once what this is, how things stand and what to do next. The one signature idea makes the data easier to read; drop it if it needs explaining. No decoration without a meaning (cute aside).
- A large, tight headline that says how things stand ("You kept $430 this month"). Few boxes: a flat colour field only for what matters most. No text under 14px.
- Space fits the use: rows of 36-44px in tools for experts, wide space in shops and sites.
- Steps and jobs show their state as a marker (tick, spinner, empty ring, cross), a word and a time; long output is split into sections that open and close.
- Draw the subject's own things as flat SVG shapes; stock icons only for controls. Each drawing has a size class (size-full, size-16), or the shared Button shrinks it to 16px.
- Choices show what they are before one is picked, by drawing, colour or words; the picked one is marked.
- A demo on a landing page plays by itself, step by step, once it is seen. A click takes over, it has a Pause button, and it holds still with reduced motion.
- One corner style per app: with round buttons, every frame, table and picture is round too. Text edited in place gets no box on focus, only a thin underline or the caret.
- A big text or prompt box gets no coloured frame when clicked: its ground changes a little in tone and the cursor shows (outline: 3px solid transparent stays, for high contrast mode). Every form field has a border people can see (--input at 3:1 against its card). Small form fields and buttons keep a visible keyboard focus. A box or control on a picture or drawing takes the picture's own colours and light, never plain black or white with an outline.
- The add control stands where the new item will appear. A sidebar collapses, by a full row at its very bottom, and remembers it. Theme switch: one sun or moon icon button in apps people work in, none on news, hotel, shop or event sites.
- "Like <brand>" means its structure and feel, with own colours, name and one own idea.
- On a 390px phone nothing scrolls sideways, the brand is never clipped and button labels never wrap. Balance headline lines (text-wrap). Disabled controls stay readable; selects and time fields leave room for their arrow.

Avoid, unless the user asks for it:
${list(avoid)}`;

/** Shared by Enhance and the system prompt. */
export const STYLE_GUIDE = guide(` A named style is followed fully, not toned down. With no style named, do not reach for minimalist by habit: name the look after something real from the subject's world (its objects, places, print) and take colours, type and shapes from there. If the same look would fit any other app, choose again.

Recipes (starting points to adapt to the subject; the fonts and colours are examples, not defaults):
${recipeLines}

Colour themes, for when the user names no colour. Choose by subject, never by list order; when two fit, take the less expected one, or make your own as strong. Order: ground, surface, text, quiet text, accent, text on accent; fields are for flat areas and charts, with near-black text.
${themeLines}`, [...STYLE_AVOID, ...LOOKS_BY_HABIT]);

/** For a run whose style is composed already: nothing left to choose, and nothing here speaks against it. */
export const STYLE_GUIDE_WITH_KIT = guide(" The look is decided in <design_kit>, which also wins over the lines below.", STYLE_AVOID);

/** What a written design direction holds. */
export const DIRECTION_PARTS =
  "the look by name and why it fits; background, text and one main accent as real colours for light and dark; typeface pair; shape, borders and density; icon style; motion; one signature element that only this product would have; the user's bans, word for word";

/** The heading each swarm helper gets the direction under. */
export const directionSection = (direction: string | undefined) =>
  `## Design direction (binding)\n${direction ? `${direction}\n` : ""}Your pages must look like one product with the others: use the theme's tokens, fonts, radius and shared components as they are in the theme file, and carry the signature element where it fits. Do not add colours, fonts or a look of your own.\n${STYLE_BAN}`;
