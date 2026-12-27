import type { Colours } from "./colour-words";
import { coloursInWords, NEGATION, wantsSoft } from "./colour-words";
import { isPickableKit } from "./names";
import type { DesignKitName } from "./index";

/** Heading and text face on Google Fonts and Fontsource, with weights both have. */
type FontPair = { heading: [string, number[]]; text: [string, number[]] };
const pair = (heading: string, weights: number[], text: string, textWeights: number[]): FontPair => ({ heading: [heading, weights], text: [text, textWeights] });
/** Under the name of the heading face. */
export const FONT_PAIRS = {
  "young-serif": pair("Young Serif", [400], "Figtree", [400, 500, 600, 700]),
  fraunces: pair("Fraunces", [500, 700, 800], "Figtree", [400, 500, 600, 700]),
  newsreader: pair("Newsreader", [500, 700, 800], "Public Sans", [400, 500, 600, 700]),
  gloock: pair("Gloock", [400], "Figtree", [400, 500, 600, 700]),
  cormorant: pair("Cormorant", [500, 700], "Jost", [400, 500, 600, 700]),
  literata: pair("Literata", [500, 700, 800], "Figtree", [400, 500, 600, 700]),
  "source-serif-4": pair("Source Serif 4", [500, 700, 800], "Public Sans", [400, 500, 600, 700]),
  "playfair-display": pair("Playfair Display", [500, 700, 800], "Source Sans 3", [400, 500, 600, 700]),
  "dm-serif-display": pair("DM Serif Display", [400], "DM Sans", [400, 500, 600, 700]),
  "bodoni-moda": pair("Bodoni Moda", [500, 700, 800], "Jost", [400, 500, 600, 700]),
  "abril-fatface": pair("Abril Fatface", [400], "Lato", [400, 700]),
  lora: pair("Lora", [500, 700], "Nunito Sans", [400, 500, 600, 700]),
  "libre-baskerville": pair("Libre Baskerville", [500, 700], "Libre Franklin", [400, 500, 600, 700]),
  "eb-garamond": pair("EB Garamond", [500, 700, 800], "Work Sans", [400, 500, 600, 700]),
  spectral: pair("Spectral", [500, 700, 800], "Karla", [400, 500, 600, 700]),
  "instrument-serif": pair("Instrument Serif", [400], "Instrument Sans", [400, 500, 600, 700]),
  bitter: pair("Bitter", [500, 700, 800], "Mulish", [400, 500, 600, 700]),
  "zilla-slab": pair("Zilla Slab", [500, 700], "IBM Plex Sans", [400, 500, 600, 700]),
  "alfa-slab-one": pair("Alfa Slab One", [400], "Cabin", [400, 500, 600, 700]),
  rokkitt: pair("Rokkitt", [500, 700, 800], "Karla", [400, 500, 600, 700]),
  "archivo-black": pair("Archivo Black", [400], "Archivo", [400, 500, 600, 700]),
  anton: pair("Anton", [400], "Barlow", [400, 500, 600, 700]),
  "bebas-neue": pair("Bebas Neue", [400], "Barlow", [400, 500, 600, 700]),
  oswald: pair("Oswald", [500, 700], "Source Sans 3", [400, 500, 600, 700]),
  "league-gothic": pair("League Gothic", [400], "Work Sans", [400, 500, 600, 700]),
  "space-grotesk": pair("Space Grotesk", [500, 700], "DM Sans", [400, 500, 600, 700]),
  syne: pair("Syne", [500, 700, 800], "Manrope", [400, 500, 600, 700]),
  unbounded: pair("Unbounded", [500, 700, 800], "Figtree", [400, 500, 600, 700]),
  "bricolage-grotesque": pair("Bricolage Grotesque", [500, 700, 800], "Onest", [400, 500, 600, 700]),
  "familjen-grotesk": pair("Familjen Grotesk", [500, 700], "Newsreader", [400, 500, 600, 700]),
  gabarito: pair("Gabarito", [500, 700, 800], "Nunito", [400, 500, 600, 700]),
  "baloo-2": pair("Baloo 2", [500, 700, 800], "Nunito", [400, 500, 600, 700]),
  fredoka: pair("Fredoka", [500, 700], "Nunito", [400, 500, 600, 700]),
  grandstander: pair("Grandstander", [500, 700, 800], "Nunito", [400, 500, 600, 700]),
  chango: pair("Chango", [400], "Rethink Sans", [400, 500, 600, 700]),
  "lilita-one": pair("Lilita One", [400], "Mulish", [400, 500, 600, 700]),
  "titan-one": pair("Titan One", [400], "Nunito", [400, 500, 600, 700]),
  bungee: pair("Bungee", [400], "Hind", [400, 500, 600, 700]),
  shrikhand: pair("Shrikhand", [400], "Cabin", [400, 500, 600, 700]),
  pacifico: pair("Pacifico", [400], "Mulish", [400, 500, 600, 700]),
  lobster: pair("Lobster", [400], "Cabin", [400, 500, 600, 700]),
  caveat: pair("Caveat", [500, 700], "Nunito Sans", [400, 500, 600, 700]),
  gaegu: pair("Gaegu", [400, 700], "Nunito", [400, 500, 600, 700]),
  "amatic-sc": pair("Amatic SC", [400, 700], "Josefin Sans", [400, 500, 600, 700]),
  "josefin-sans": pair("Josefin Sans", [500, 700], "Lora", [400, 500, 600, 700]),
  limelight: pair("Limelight", [400], "Josefin Sans", [400, 500, 600, 700]),
  cinzel: pair("Cinzel", [500, 700, 800], "EB Garamond", [400, 500, 600, 700]),
  marcellus: pair("Marcellus", [400], "Mulish", [400, 500, 600, 700]),
  forum: pair("Forum", [400], "Jost", [400, 500, 600, 700]),
  "special-elite": pair("Special Elite", [400], "Courier Prime", [400, 700]),
  "jetbrains-mono": pair("JetBrains Mono", [500, 700, 800], "IBM Plex Sans", [400, 500, 600, 700]),
  "ibm-plex-mono": pair("IBM Plex Mono", [500, 700], "IBM Plex Sans", [400, 500, 600, 700]),
  "space-mono": pair("Space Mono", [400, 700], "Space Grotesk", [400, 500, 600, 700]),
  "jersey-10": pair("Jersey 10", [400], "Onest", [400, 500, 600, 700]),
  "vt323": pair("VT323", [400], "IBM Plex Mono", [400, 500, 600, 700]),
  "chakra-petch": pair("Chakra Petch", [500, 700], "Barlow", [400, 500, 600, 700]),
  orbitron: pair("Orbitron", [500, 700, 800], "Exo 2", [400, 500, 600, 700]),
  righteous: pair("Righteous", [400], "Cabin", [400, 500, 600, 700]),
  rye: pair("Rye", [400], "Bitter", [400, 500, 600, 700]),
  "grenze-gotisch": pair("Grenze Gotisch", [500, 700, 800], "Grenze", [400, 500, 600, 700]),
  "yeseva-one": pair("Yeseva One", [400], "Josefin Sans", [400, 500, 600, 700]),
  "rozha-one": pair("Rozha One", [400], "Hind", [400, 500, 600, 700]),
  philosopher: pair("Philosopher", [400, 700], "Mulish", [400, 500, 600, 700]),
  "im-fell-english": pair("IM Fell English", [400], "EB Garamond", [400, 500, 600, 700]),
  "berkshire-swash": pair("Berkshire Swash", [400], "Lora", [400, 500, 600, 700]),
  "concert-one": pair("Concert One", [400], "Mulish", [400, 500, 600, 700]),
  "passion-one": pair("Passion One", [400, 700], "Cabin", [400, 500, 600, 700]),
  staatliches: pair("Staatliches", [400], "Barlow", [400, 500, 600, 700]),
  "shippori-mincho": pair("Shippori Mincho", [500, 700, 800], "Zen Kaku Gothic New", [400, 500, 700]),
  "atkinson-hyperlegible": pair("Atkinson Hyperlegible", [400, 700], "Atkinson Hyperlegible", [400, 700]),
  geist: pair("Geist", [500, 700, 800], "Geist", [400, 500, 600, 700]),
  "hanken-grotesk": pair("Hanken Grotesk", [500, 700, 800], "Hanken Grotesk", [400, 500, 600, 700]),
  "schibsted-grotesk": pair("Schibsted Grotesk", [500, 700, 800], "Schibsted Grotesk", [400, 500, 600, 700]),
} satisfies Record<string, FontPair>;
export type FontPairName = keyof typeof FONT_PAIRS;

const CORNERS = ["sharp", "soft", "round"] as const;
const LINES = ["none", "thin", "thick"] as const;
const DEPTHS = ["flat", "lifted", "hard", "glass", "clay", "raised", "bevel", "glow"] as const;
const TEXTURES = ["plain", "paper", "dots", "grid", "stripes", "halftone", "scanlines", "checks", "ruled", "waves", "zigzag", "terrazzo", "stars", "weave", "tiles", "sunburst", "orbs"] as const;
const SPACES = ["airy", "normal", "dense"] as const;

/** One person's look, composed: a kit is only its skeleton. */
export interface Style {
  /** "1960s seaside postcard": a few words. */
  name: string;
  kit: DesignKitName;
  colours: Colours;
  fonts: FontPairName;
  corners: (typeof CORNERS)[number];
  lines: (typeof LINES)[number];
  depth: (typeof DEPTHS)[number];
  texture: (typeof TEXTURES)[number];
  space: (typeof SPACES)[number];
  /** One visible idea from their subject, one line. */
  signature: string;
}
type Tone = "quiet" | "loud" | "warm" | "play";
/** A style to start from. `worldsFor` chooses its kit and one of its colours and faces for somebody. */
export interface StyleWorld extends Style {
  /** Subjects and feelings it suits, keys of SUBJECTS and FEELS. */
  suits: readonly string[];
  tone: Tone;
}

const SUBJECTS: Record<string, RegExp> = {
  food: /\b(?:food|caf[eé]s?|coffee|restaurants?|bakery|baker|bak(?:e|ing)|recipes?|cook(?:ing|book)?|kitchen|meals?|menu|bar|pub|wine|tea|pizza|burgers?|sushi|ice cream|catering|groceries|grocery|cakes?|bistro|brewery|beer)\b/i,
  shop: /\b(?:shop|store|sell(?:ing)?|products?|boutique|market(?:place)?|e-?commerce|orders?|merch|florist|flowers)\b/i,
  craft: /\b(?:craft\w*|handmade|pottery|ceramics?|knit\w*|crochet|sew\w*|wood\w*|carpenter|joiner|jewell?ery|candles?|diy|leather|printmak\w*|studio|maker)\b/i,
  nature: /\b(?:nature|garden\w*|plants?|farm\w*|forest|birds?|hik\w+|flowers|weather|sea|ocean|mountains?|climate|environment\w*|sustainab\w*)\b/i,
  health: /\b(?:health|doctors?|clinic|dentists?|therap\w+|medic\w+|pills?|yoga|wellness|meditat\w+|sleep|water reminder|hydration|nurs\w+|physio\w*|stress|anxiety|fitness|diet|massage)\b/i,
  kids: /\b(?:kids?|child(?:ren)?|toddlers?|babies|baby (?!blue|pink)|kindergarten|(?:[2-9]|two|three|four|five|six|seven|eight|nine)[- ]years?[- ]olds?|toys?|parents?)\b/i,
  tech: /\b(?:software|saas|startup|app landing|api|developers?|code|coding|ai|data|robot\w*|electronics|cloud|devops|server|hosting|agency|dashboard)\b/i,
  money: /\b(?:money|budget\w*|expenses?|savings?|bank\w*|financ\w+|invest\w*|invoices?|accounting|accountants?|tax(?:es)?|insurance|crypto|stocks?)\b/i,
  work: /\b(?:work|jobs?|business|compan(?:y|ies)|team|office|clients?|customers?|crm|projects?|tasks?|to-?dos?|shifts?|rota|construction|plumb\w+|electrician|cleaning|consult\w*|recruit\w*|inventory|admin)\b/i,
  culture: /\b(?:art|artists?|portfolio|photo\w*|film|movies?|cinema|books?|reading|librar(?:y|ies)|magazine|blog|writ\w+|poe\w+|museum|gallery|theat(?:re|er)|design\w*|anime|comics?|news|history)\b/i,
  music: /\b(?:music\w*|bands?|songs?|albums?|dj|concerts?|podcasts?|radio|choir|guitar|piano|playlist)\b/i,
  sport: /\b(?:sports?|gym|workouts?|training|running|runners?|football|soccer|tennis|cycling|bik(?:e|es|ing)|swim\w*|climb\w*|yoga|martial|boxing|padel|golf|ski\w*|team results?)\b/i,
  travel: /\b(?:travel\w*|trips?|holidays?|vacations?|hotel|hostel|tours?|flights?|trains?|itinerary|camping|airbnb|guest ?house|city guide|beach)\b/i,
  home: /\b(?:home|house(?:s|hold)?|apartments?|flats?|rent\w*|interior|furniture|real estate|property|cleaning|chores|decor|renovat\w+)\b/i,
  beauty: /\b(?:beauty|salon|hair\w*|barber|nails?|skin\w*|cosmetics?|make-?up|perfume|fashion|clothes|clothing|outfits?|tattoos?|spa)\b/i,
  event: /\b(?:events?|wedding|birthday|party|festival|invitation|rsvp|conference|fair|celebration|fundraiser)\b/i,
  learning: /\b(?:learn\w*|stud(?:y|ies|ent|ents|ying)|school|course|lessons?|teach\w*|quiz\w*|exams?|language|maths?|science|university|flashcards?|homework)\b/i,
  personal: /\b(?:my day|diary|journal|habits?|mood|notes?|dreams?|reminders?|planner|goals?|memories|personal|routine|bucket list|wish ?list|gratitude)\b/i,
  pets: /\b(?:pets?|dogs?|cats?|pupp(?:y|ies)|kittens?|vet|aquarium|horses?|rabbits?|hamsters?|grooming)\b/i,
  law: /\b(?:law(?:yers?)?|legal|attorneys?|solicitors?|notary|court|tenancy|rights|immigration)\b/i,
  games: /\b(?:games?|gam(?:ing|ers?)|quests?|puzzles?|chess|cards?|dungeons?|esports?|clan|arcade)\b/i,
  community: /\b(?:communit(?:y|ies)|club|neighbou?r\w*|volunteers?|charity|church|mosque|temple|members?|village|non-?profit|association|friends)\b/i,
  vehicles: /\b(?:cars?|garage|mechanic|motor\w*|vehicles?|driving|taxi|truck\w*|repair)\b/i,
};
/** What somebody says about the look itself: it counts more than the subject. */
const FEELS: Record<string, RegExp> = {
  cute: /\b(?:cute\w*|kawaii|coquette|adorable|girly|sweet (?:look|design|style)|stickers?)\b/i,
  cosy: /\b(?:cos[yi]e?|cozy|warm|homely|snug|friendly)\b/i,
  calm: /\b(?:calm\w*|quiet|peaceful|soothing|relax\w*|gentle|soft|zen|slow)\b/i,
  elegant: /\b(?:elegant|luxur\w+|classy|refined|premium|high-?end|sophisticated|royal|art deco)\b/i,
  retro: /\b(?:retro|vintage|old[- ]school|nostalgi\w+|(?:19)?[2-9]0'?s|mid-?century|art deco|classic)\b/i,
  bold: /\b(?:bold|loud|striking|strong|edgy|punk|brutalis\w+|crazy|wild)\b/i,
  dark: /\b(?:dark (?:mode|look|theme|design|website|app)|black|gothic|cyberpunk|neon)\b/i,
  natural: /\b(?:natural|organic|earthy|rustic|botanical|boho)\b/i,
  playful: /\b(?:playful|fun|cheerful|colou?rful|happy|quirky|whimsical)\b/i,
  sober: /\b(?:sober|serious|professional|trustworthy|formal|corporate|nothing flashy|not flashy|clean)\b/i,
  minimal: /\b(?:minimal\w*|simple look|swiss|plain (?:look|design)|scandinavian|nordic)\b/i,
};
/** Where a loud or childish surprise would be an insult. */
const SOBER = /\b(?:law(?:yers?)?|legal|attorneys?|solicitors?|clinic|doctors?|dentists?|funeral|therap\w+|bank\w*|insurance|accountants?|tax(?:es)?|notary|stress|anxiety|sleep|grief)\b/i;

/** Two colours each as "main+second", ":soft" or ":strong" behind. */
const ROWS: [name: string, suits: string, tone: Tone, colours: string, fonts: string, parts: string, signature: string][] = [
  ["1960s seaside postcard", "travel food shop retro", "warm", "#E4572E+#2E86AB:strong #F2B134+#1B998B", "fraunces lobster", "soft thin flat paper airy", "a postage stamp with a wavy postmark on the main picture"],
  ["Old corner bakery", "food shop cosy retro", "warm", "#C4653F+#F3D9B1 #7C5236+#F2B5A0", "berkshire-swash young-serif", "soft thin flat paper normal", "today's goods chalked on a hanging board"],
  ["Greengrocer's paper bag", "food nature shop natural", "warm", "#3F7D3A+#E9C46A #D9772B+#5A7F3C", "rokkitt bitter", "sharp thin flat paper normal", "prices written by hand on small cardboard tags"],
  ["Tinned fish label", "food shop retro bold", "loud", "#1F5FA8+#F4C430:strong #D2342E+#F3E3C3:strong", "limelight yeseva-one", "round thick flat plain normal", "a round tin seen from above holds the main thing"],
  ["Italian espresso bar", "food shop elegant retro", "loud", "#A4262C+#F5E9D3 #1E5B3C+#D9A520", "righteous bodoni-moda", "round thin flat plain normal", "a long counter line with cups on it"],
  ["Night market stall", "food shop community bold", "loud", "#141414+#FFB627 #141414+#FF5A36", "bungee rozha-one", "sharp thick flat plain dense", "a row of small paper lanterns that light up under the pointer"],
  ["Farm shop crate", "food nature shop natural", "warm", "#5A7F3C+#F2D7A0 #8A5A2B+#A8C686", "zilla-slab alfa-slab-one", "sharp thick flat plain normal", "crate stencils as section names"],
  ["Ice cream parlour", "food kids shop playful", "play", "#F29CA8+#A9E2C6 #8CCBEE+#FBE870", "pacifico titan-one", "round none flat stripes airy", "scoops pile up as people choose"],
  ["Spice merchant's drawers", "food craft shop natural", "warm", "#C1541C+#E0A526 #8E2F1E+#D9A520", "philosopher marcellus", "sharp thin flat grid normal", "a cabinet of small labelled drawers as the menu"],
  ["Tea house at dusk", "food health calm elegant", "quiet", "#5C6B4A+#D9C7A0 #8A4B38+#CFD8C0", "shippori-mincho cormorant", "soft thin flat paper airy", "steam rising from one cup, drawn in a single line"],
  ["Lunch counter menu", "food work retro", "loud", "#D2342E+#8CCBEE #1B7F79+#F6E7CB", "league-gothic staatliches", "soft thick flat grid normal", "a letter board with movable letters"],
  ["Wine cellar ledger", "food elegant sober", "quiet", "#6B1B32+#D8C3A5 #4A2A1E+#C99A5B", "cinzel eb-garamond", "sharp thin flat paper normal", "a wax seal that marks the chosen thing"],
  ["Citrus crate art", "food shop retro bold", "loud", "#F5842A+#1E6E5C:strong #F2C230+#24598F:strong", "shrikhand chango", "soft thick flat plain normal", "one huge fruit cut in half behind the headline"],
  ["Sushi conveyor", "food tech playful", "play", "#E8553D+#F7E6D4 #2B4C5E+#F79A86", "baloo-2 bricolage-grotesque", "round thin flat plain normal", "things pass by on small plates on a slow belt"],
  ["Letterpress studio", "craft culture shop retro", "quiet", "#1F1F1F+#C3372B #22406B+#E8DCC2", "rokkitt im-fell-english", "sharp thin flat paper airy", "big wooden type set crooked by a hair"],
  ["Botanical field notes", "nature learning craft natural", "quiet", "#4E6B3A+#E3D3A8 #7A5B2E+#9DB58A", "im-fell-english spectral", "sharp thin flat paper airy", "pressed plants with Latin-style labels beside the text"],
  ["Pottery studio shelf", "craft shop home natural calm", "warm", "#A9603F+#D8C6AE #5F7A78+#E0C9A6", "fraunces young-serif", "round none flat plain airy", "unglazed shapes standing in a row, one per section"],
  ["Knitting pattern", "craft cosy home", "warm", "#B8433F+#F0E2CC #2F5D62+#E9B872", "bitter gabarito", "soft thin flat grid normal", "progress shown as rows of stitches"],
  ["Quilt of many hands", "craft community cosy", "play", "#D1495B+#EDAE49 #30638E+#F2C6A0", "concert-one bitter", "sharp thin flat grid dense", "every entry is a patch that joins the blanket"],
  ["Woodworker's bench", "craft home work natural", "warm", "#8A5A2B+#3E5C50 #B5722F+#E7D3B1", "zilla-slab rokkitt", "sharp thin flat plain normal", "a folding rule along the edge that measures the page"],
  ["Blueprint table", "craft tech work home", "quiet", "#1D4E89+#F2E9D8:strong #17456B+#F2A65A", "ibm-plex-mono space-mono", "sharp thin flat grid normal", "dimension lines with arrows around the main thing"],
  ["Linocut poster", "craft culture nature bold", "loud", "#1E1E1E+#E0502F #1F4D3A+#F0D9A8", "passion-one archivo-black", "sharp thick flat plain normal", "one bold carved picture with visible gouge marks"],
  ["Sewing tin", "craft home cosy retro", "play", "#C0596B+#F2D8B8 #3C7A89+#F4B9A7", "grandstander lora", "round thin flat stripes normal", "buttons and thread that hold things in place"],
  ["Paper cut theatre", "craft kids culture playful", "play", "#E4572E+#17BEBB #2E5E4E+#FFC857", "gabarito fredoka", "soft none lifted plain normal", "layers of cut paper that open like a stage"],
  ["Stamp collector's album", "craft learning travel retro", "quiet", "#8A3324+#D9CBA3 #2A5A6B+#E4C590", "libre-baskerville special-elite", "sharp thin flat grid normal", "things mounted in a grid with small paper corners"],
  ["Mountain hut logbook", "travel nature sport natural", "warm", "#2F4F3E+#D96C3B #7A3B2E+#C9D3C0", "rokkitt bitter", "sharp thin flat paper normal", "a height line that climbs along the page"],
  ["Desert motel sign", "travel home retro bold", "loud", "#E26D5A+#2A9D8F:strong #F3A712+#3A5A78:strong", "righteous rye", "round thick flat plain normal", "a tall roadside sign with an arrow of small bulbs"],
  ["Harbour signal flags", "travel sport bold", "loud", "#0B4F8A+#F5C518:strong #C8102E+#F4F1E8:strong", "staatliches archivo-black", "sharp none flat plain normal", "each section has its own flag made of two colours"],
  ["Night train", "travel culture elegant dark", "quiet", "#1C2B3A+#E0B55B #2B1E1A+#C9502E", "limelight josefin-sans", "soft thin flat stripes normal", "a window strip with lights passing by"],
  ["Alpine ski poster", "travel sport retro bold", "loud", "#D9342B+#BFE0F2:strong #1E5AA8+#F6D55C:strong", "league-gothic bebas-neue", "sharp none flat plain airy", "one steep slope cuts the page from corner to corner"],
  ["City transit map", "travel tech work", "loud", "#0A6EBD+#E4002B #00843D+#FFC72C", "schibsted-grotesk hanken-grotesk", "round thick flat plain normal", "coloured lines with stops lead through the page"],
  ["Island ferry timetable", "travel work calm", "quiet", "#1F6F8B+#F2E3C6 #3B7A57+#F0C987", "space-grotesk familjen-grotesk", "sharp thin flat plain normal", "the next departure stands above everything"],
  ["Safari field tent", "travel nature natural", "warm", "#9C7A3C+#4F5D3A #B5651D+#DCCFA7", "special-elite zilla-slab", "soft thin flat paper normal", "canvas labels tied on with string"],
  ["Tide pool", "nature kids learning calm", "play", "#1B8A8F+#F4A48A #2A7F9E+#F6D186", "fredoka baloo-2", "round none flat plain airy", "small creatures hide between the sections"],
  ["Rainy window", "nature personal calm", "quiet", "#4B6A7C+#D9D2C0 #5F7A6B+#C7D6DB", "literata spectral", "soft none flat plain airy", "slow drops run down the first picture"],
  ["Alpine meadow", "nature health calm natural", "warm", "#5E8C4A+#F2C14E #3E7CB1+#F4E3B2", "gabarito lora", "round none flat plain airy", "the flowers of the month stand along the lower edge"],
  ["Bird watcher's hide", "nature learning personal", "quiet", "#5B5A3C+#C96F3B #3F5E63+#E3C77B", "spectral literata", "sharp thin flat paper normal", "a narrow lookout strip frames each picture"],
  ["Mushroom hunter's basket", "nature food natural cosy", "warm", "#8B4A2F+#E8D8BC #6A6B3A+#D98E4A", "young-serif berkshire-swash", "soft thin flat paper normal", "finds laid out on moss by size"],
  ["Night sky atlas", "nature learning tech dark", "quiet", "#14213D+#F5D27A #0E2A35+#E9C9A1", "forum marcellus", "sharp thin flat dots airy", "thin lines join things into constellations"],
  ["Greenhouse", "nature home shop natural", "warm", "#2E7D4F+#F3E9C9 #4C9A6A+#E88D67", "bricolage-grotesque dm-serif-display", "soft thin flat grid airy", "glass panes with leaves pressed against them"],
  ["Vegetable garden plan", "nature home food natural", "play", "#4B8B3B+#E07A3F #7A5230+#9CCB6B", "gaegu gabarito", "soft thin flat grid normal", "beds seen from above, one for each thing"],
  ["River stones", "nature health calm", "quiet", "#5D6D6E+#D7CCB9 #7C6F64+#B9CBC4", "marcellus philosopher", "round none flat plain airy", "smooth stones as buttons that settle when pressed"],
  ["Autumn orchard", "nature food cosy", "warm", "#B23A2E+#E9B44C #C46A1B+#8A9A5B", "fraunces rozha-one", "soft thin flat plain normal", "a branch grows a fruit for each entry"],
  ["Herbal apothecary", "health beauty shop natural", "quiet", "#2F5D50+#E6D5B0 #7B4B2A+#BFCBA8", "im-fell-english cinzel", "sharp thin flat paper normal", "brown bottles with typeset labels"],
  ["Swimming pool lane", "sport health calm", "loud", "#1093C2+#F25F4C #0E8C8C+#FFE27A", "syne hanken-grotesk", "round none flat stripes airy", "lane ropes divide the page"],
  ["Old boxing gym", "sport retro bold", "loud", "#B3202A+#E9DFC7:strong #1D1D1D+#D9A520", "league-gothic alfa-slab-one", "sharp thick flat plain dense", "a fight card lists what is next"],
  ["Cycling jersey", "sport bold playful", "loud", "#F2B705+#1E4FA3:strong #D7263D+#F6F1E1:strong", "anton passion-one", "soft none flat stripes normal", "broad chest bands carry the numbers"],
  ["Running track", "sport bold", "loud", "#C8472B+#F6EFE4:strong #1E6B52+#F7C548", "bebas-neue oswald", "round thick flat plain normal", "curved lanes with a marker for today"],
  ["Tennis club 1975", "sport elegant retro", "quiet", "#2F6B3C+#F4EBD0 #A8442A+#CFE0C3", "josefin-sans abril-fatface", "soft thin flat plain airy", "white court lines frame the page"],
  ["Climbing wall", "sport playful bold", "play", "#F25C54+#2EC4B6 #3A86C8+#FFBE0B", "lilita-one unbounded", "round none flat dots normal", "coloured holds lead up to the goal"],
  ["Football sticker album", "sport kids playful retro", "play", "#0B7A4B+#F7D02C:strong #C6283A+#8CCBEE", "staatliches bungee", "soft thick flat grid dense", "empty slots that wait for the next one"],
  ["Skate zine", "sport culture bold", "loud", "#111111+#F2E205:strong #111111+#FF5C39:strong", "archivo-black special-elite", "sharp thick hard paper dense", "torn copies laid askew under the headline"],
  ["Dojo", "sport health calm sober", "quiet", "#8E1B1B+#EFE6D5 #2B2B2B+#C9A66B", "shippori-mincho cinzel", "sharp thin flat plain airy", "one brush stroke that grows with each step"],
  ["Chalk board", "learning kids work", "play", "#2F4F43+#F6E27F #36454F+#F4B6A6", "gaegu amatic-sc", "soft thin flat plain normal", "sums and arrows drawn in chalk around the answer"],
  ["School exercise book", "learning kids personal", "play", "#2F6DB5+#F05D5E #3A8C5F+#F7C94B", "gaegu baloo-2", "soft thin flat grid normal", "a red margin line with small ticks beside it"],
  ["Encyclopaedia plate", "learning culture nature elegant", "quiet", "#5A4632+#B8CBB0 #35506B+#E5CFA3", "libre-baskerville eb-garamond", "sharp thin flat paper normal", "numbered figures with a key below"],
  ["Museum label", "culture learning elegant sober", "quiet", "#23231F+#D84C2F #3A4A3F+#E2D5BE", "hanken-grotesk instrument-serif", "sharp thin flat plain airy", "one object alone on the wall with a small card beside it"],
  ["Library card", "learning culture personal retro", "quiet", "#7A2E2E+#EADFC4 #2D5548+#E8C98B", "special-elite libre-baskerville", "soft thin flat paper normal", "date stamps in a column show what happened"],
  ["Space programme 1969", "tech learning retro bold", "loud", "#E03C31+#1D3557 #F07F22+#E8E4D9", "space-mono oswald", "round thin flat grid normal", "a round mission patch for the main goal"],
  ["Science fair", "learning kids tech playful", "play", "#2BA8A0+#FF8552 #F0B429+#3178B8", "bricolage-grotesque concert-one", "soft thick flat dots normal", "a folded three-part board shows question, try and result"],
  ["Chemistry set", "learning tech playful", "play", "#1C9C8C+#F6C445 #D8523F+#A8DADC", "chakra-petch gabarito", "round thin flat grid normal", "flasks fill up as numbers rise"],
  ["Old sea chart", "travel learning retro elegant", "quiet", "#2C5F6E+#E9D5A7 #8B4A2B+#C6D5CC", "im-fell-english grenze-gotisch", "sharp thin flat paper normal", "a compass rose and dotted route tie the sections together"],
  ["Radio workshop", "tech craft music retro", "warm", "#C65D21+#2F5D62 #8C5E2A+#EFD9AE", "chango righteous", "round thin flat plain normal", "a tuning scale with a needle picks the section"],
  ["Signal lamp", "tech work dark", "loud", "#151515+#F5A300 #12181B+#3DDC97", "jetbrains-mono chakra-petch", "sharp thin flat grid dense", "one lamp that says whether all is well"],
  ["Paper terminal", "tech work sober", "quiet", "#1E1E1C+#D9480F #20403A+#F0E7D3", "ibm-plex-mono jetbrains-mono", "sharp thin flat paper dense", "a printed strip with holes along its edge"],
  ["Pocket calculator", "tech money retro playful", "play", "#3B3B36+#F28C28 #5B6B5D+#E8D9B0", "space-mono vt323", "soft none lifted plain dense", "thick keys that go down when pressed"],
  ["Weather station", "tech nature work", "quiet", "#2A6F97+#F4B942 #4F6D7A+#E8DAB2", "geist space-grotesk", "soft thin flat grid normal", "thin gauges with one coloured needle"],
  ["Robot toy box", "tech kids games playful", "play", "#E63946+#F1C453 #2A9D8F+#F4A261", "lilita-one chakra-petch", "round thick flat plain normal", "a tin robot whose dials show the numbers"],
  ["Clear glass lab", "tech health sober", "quiet", "#0F7173+#E7ECEB #2563A8+#DCE8EE", "geist hanken-grotesk", "soft thin flat plain airy", "one measured line that explains the main number"],
  ["Shipping container", "work tech bold", "loud", "#D1462F+#24505C:strong #1F6F9C+#F2B134", "oswald staatliches", "sharp thick flat stripes dense", "big stencilled codes name the parts"],
  ["Builder's yard", "work home craft bold", "loud", "#F2A900+#22262A:strong #E8590C+#E6E1D6", "alfa-slab-one anton", "sharp thick flat stripes normal", "a striped barrier edge and a job ticket"],
  ["Workshop manual", "work craft vehicles retro", "quiet", "#A63D2F+#E9DFCB #2E5266+#D9B26F", "oswald zilla-slab", "sharp thin flat grid normal", "exploded drawings with numbers and leader lines"],
  ["Petrol station 1950", "vehicles travel retro bold", "loud", "#C1272D+#F3E9D2:strong #1A7F7A+#F6BE4F", "righteous lobster", "round thick flat plain normal", "pump dials roll to the number"],
  ["Racing garage", "vehicles sport bold", "loud", "#0F4C81+#F26419:strong #1B4332+#F4D35E", "orbitron passion-one", "soft none flat stripes normal", "a start number in a white circle"],
  ["Ledger and fountain pen", "money work law sober", "quiet", "#22403A+#D9C08C #1F3A5F+#D8CDB8", "newsreader source-serif-4", "sharp thin flat paper normal", "double rules close every sum"],
  ["Stone courthouse", "law money work sober elegant", "quiet", "#33383D+#B89B5E #5B2A2A+#D9D2C3", "source-serif-4 cinzel", "sharp thin flat plain airy", "a numbered margin beside every paragraph"],
  ["Private bank 1920", "money law elegant retro", "quiet", "#1E3D34+#C9A45C #3C2A21+#CDB891", "limelight bodoni-moda", "sharp thin flat plain airy", "a fine engraved border around the first page"],
  ["Plain good advice", "law health money work sober", "quiet", "#1F5673+#E5DCC9 #44603F+#E9D9B8", "source-serif-4 literata", "soft thin flat plain normal", "each question is answered in its first sentence, set large"],
  ["Market hall numbers", "money shop work bold", "loud", "#0E6E4E+#F6C644 #C8452E+#F1E4CC", "schibsted-grotesk anton", "sharp thick flat plain dense", "large price numbers on loose cards"],
  ["Savings jar", "money personal kids playful", "play", "#F0A93B+#3C8D93 #4FA35A+#F6D7C3", "fredoka gabarito", "round none flat plain normal", "a jar fills up with coins one can count"],
  ["Swiss timetable", "work money tech sober", "quiet", "#D32F2F+#F0F0EC #1C1C1C+#E53E2F", "hanken-grotesk schibsted-grotesk", "sharp none flat grid normal", "one huge number on a strict grid"],
  ["Post office counter", "work community shop retro", "warm", "#D9A404+#1F3A63 #B3322B+#E6D8B8", "zilla-slab bitter", "soft thin flat paper normal", "parcels with labels that move along a shelf"],
  ["Vinyl sleeve 1962", "music culture retro elegant", "loud", "#E0592A+#1F6F78 #2D4A9E+#F1B24A", "syne abril-fatface", "sharp none flat plain airy", "a grid of circles and half circles that turns on a press"],
  ["Punk flyer", "music culture bold dark", "loud", "#111111+#E8302A:strong #F5E51B+#111111:strong", "special-elite archivo-black", "sharp thick hard paper dense", "cut-out letters for one single word"],
  ["Jazz cellar", "music culture elegant dark", "quiet", "#1B2430+#E3A857 #3A1D1D+#D98E5F", "limelight forum", "soft none flat plain normal", "one lamp lights the thing that is on now"],
  ["Cassette mix", "music personal retro playful", "play", "#F2784B+#2C7DA0 #E8AE2E+#C8475C", "chango gaegu", "soft thick flat stripes normal", "handwritten track list on the inlay"],
  ["Concert ticket", "music event culture bold", "loud", "#E4353E+#F6DFA4 #0D6E6E+#FFB34A", "staatliches bebas-neue", "soft thin flat plain normal", "a stub with a dotted line that tears off"],
  ["Brass band parade", "music community event playful", "play", "#C62F2F+#F2C230 #1D5FA5+#F2D7A6", "shrikhand rozha-one", "round thick flat stripes normal", "bunting and drum stripes on the edges"],
  ["Opera programme", "music culture event elegant", "quiet", "#7D1D2B+#E9D3A1 #1F3B4D+#D9B382", "bodoni-moda playfair-display", "sharp thin flat plain airy", "a curtain line that parts over the title"],
  ["Silent film card", "culture retro elegant dark", "quiet", "#161616+#EDE6D6 #2A2320+#C8A05A", "limelight im-fell-english", "soft thin flat plain airy", "title cards with a drawn frame between the parts"],
  ["Comic panel", "culture kids games bold playful", "loud", "#F6C90E+#D7263D:strong #2B7FD1+#F9E04C:strong", "bungee lilita-one", "sharp thick hard dots normal", "panels of different sizes with one speech bubble"],
  ["Cinema marquee", "culture event retro bold", "loud", "#C9252D+#FCE7B2 #17496B+#F5B841", "bebas-neue limelight", "sharp thick flat plain normal", "black letters on a lit board name what is on"],
  ["Poetry chapbook", "culture personal calm elegant", "quiet", "#3E3A36+#C9705A #4A5D4E+#E8D8C3", "eb-garamond instrument-serif", "sharp none flat paper airy", "one line stands alone on each page"],
  ["Art school wall", "culture craft bold playful", "loud", "#FF5A36+#3178C6 #1FA37A+#F9C22E", "syne bricolage-grotesque", "sharp none flat plain normal", "shapes cut from coloured paper pinned at odd angles"],
  ["Gallery white cube", "culture beauty minimal elegant", "quiet", "#1C1C1C+#E8E4DC #50564F+#D9643A", "instrument-serif geist", "sharp none flat plain airy", "a tiny caption far away from a very large picture"],
  ["Risograph print", "culture craft playful bold", "play", "#F15060+#0078BF #00A95C+#FFB511", "space-grotesk grandstander", "sharp none flat dots normal", "two inks printed slightly off register"],
  ["Newspaper of one", "culture personal work sober", "quiet", "#1D1D1B+#B63A2B #2C3E50+#D7C9A8", "newsreader playfair-display", "sharp thin flat paper dense", "a masthead with today's date and edition number"],
  ["Travelling circus", "event kids community playful retro", "loud", "#D62839+#F6BD3B:strong #1B7A8C+#F7E3B5:strong", "rye shrikhand", "round thick flat stripes normal", "a striped tent opens onto the page"],
  ["Garden wedding", "event beauty elegant natural", "quiet", "#6F8F72+#EBC9BB #B5727A+#DDE3CF", "cormorant forum", "soft thin flat paper airy", "a wreath that gains a leaf with every answer"],
  ["Village fair", "event community food cosy", "play", "#C8553D+#588B8B #E3A32C+#7FA05A", "concert-one lobster", "soft thin flat stripes normal", "wooden signposts point to the sections"],
  ["Birthday table", "event kids food playful", "play", "#F28482+#84C5BC #F6BD60+#5AA9C9", "titan-one pacifico", "round none flat dots normal", "candles lit one by one"],
  ["Lantern festival", "event culture community dark", "warm", "#B8322A+#F3C26B #20303C+#F0A04B", "philosopher rozha-one", "round thin flat plain normal", "lanterns carry a wish each and drift slowly"],
  ["Paper invitation", "event elegant calm", "quiet", "#8A6A4F+#E9D8C8 #3F5B4F+#EACFC0", "gloock marcellus", "sharp thin flat paper airy", "a folded card with one torn edge"],
  ["Neighbourhood notice board", "community home work cosy", "play", "#C97B2D+#3F7CAC #3E8E6E+#F2D0A4", "gaegu bitter", "sharp thin lifted plain normal", "notes held by pins at slightly different angles"],
  ["Town hall poster", "community law work bold", "loud", "#1D4F91+#F6C445 #A8322A+#E9E2D0", "archivo-black schibsted-grotesk", "sharp none flat plain normal", "one clear demand in huge words with the date below"],
  ["Community kitchen", "community food cosy", "warm", "#D9713C+#7D9B76 #A63446+#F1D6A8", "bitter fraunces", "round thin flat plain normal", "a long table that gets a chair for each person"],
  ["Linen and light", "home health beauty calm minimal", "quiet", "#A08C72+#E6E0D4 #7F9183+#E9DCCB", "cormorant instrument-serif", "soft none flat plain airy", "a soft window shadow falls over the first screen"],
  ["Mid-century living room", "home shop retro elegant", "warm", "#C8692E+#3F7F7A #B58A28+#5B3E2B", "josefin-sans dm-serif-display", "round thin flat plain normal", "low furniture outlines stand on one long floor line"],
  ["Kitchen tiles", "home food retro cosy", "play", "#2D6FA3+#F2E8D5 #3C8C6E+#F3C969", "gabarito righteous", "sharp thin flat grid normal", "a tiled wall where one tile turns for each choice"],
  ["Key cabinet", "home travel work elegant", "warm", "#7A4E2A+#C9B57B #2F4858+#E3B778", "gloock bodoni-moda", "sharp thin flat plain normal", "numbered hooks, the free ones holding a key"],
  ["Attic of treasures", "home shop personal retro cosy", "warm", "#8C5B3F+#A9BDA5 #A84A3E+#E7D4AE", "berkshire-swash abril-fatface", "soft thin flat paper dense", "odd frames of all sizes hang close together"],
  ["Barber's pole", "beauty shop retro bold", "loud", "#C5303A+#2A5C9A #1F3D3A+#E8C27A", "rye righteous", "round thick flat stripes normal", "a turning stripe shows the waiting time"],
  ["Soap and stone", "beauty health shop natural minimal", "quiet", "#8B8B72+#E8DED0 #B07D62+#DDE0D5", "marcellus syne", "round none flat plain airy", "one bar in its wrapper, half opened"],
  ["Perfume counter 1930", "beauty shop elegant retro", "quiet", "#2B2B28+#D8B26E #8E4A49+#EAD9C5", "limelight yeseva-one", "soft thin flat plain airy", "fan shapes open behind the main thing"],
  ["Tattoo flash sheet", "beauty culture bold retro", "loud", "#1F1F1F+#C8312B #1D4E5F+#E9A23B", "berkshire-swash rye", "soft thick flat paper dense", "motifs laid out on one sheet to choose from"],
  ["Fashion lookbook", "beauty shop culture elegant minimal", "quiet", "#141414+#E3D9CC #A23B2A+#EFE8DD", "bodoni-moda syne", "sharp none flat plain airy", "very large pictures cut hard at the edge"],
  ["Denim workwear", "beauty shop work natural", "warm", "#2F4B6E+#D9A35B #6B4A2F+#B8C4C9", "alfa-slab-one rokkitt", "sharp thin flat plain normal", "double stitching along the edges and a leather label"],
  ["Dog park", "pets community playful", "play", "#E9893A+#4D9A6A #3A89C9+#F6CF65", "baloo-2 lilita-one", "round none flat plain normal", "paw prints walk to the main button"],
  ["Cat on the windowsill", "pets home cosy calm", "play", "#C97F4E+#6F9A9A #6A6F8A+#F1C9A5", "grandstander caveat", "round thin flat plain airy", "a cat lies on the edge of a box and looks up"],
  ["Aquarium shop", "pets nature shop playful", "play", "#0E8F9E+#FF9F5A #1F6FA0+#F7D154", "unbounded fredoka", "round none flat plain normal", "slow fish swim behind the glass of the header"],
  ["Vet with warm hands", "pets health sober cosy", "warm", "#3C7D6B+#F0D3B4 #336B87+#F3C98B", "gabarito literata", "round thin flat plain normal", "a small line drawing of the animal the visit is for"],
  ["Arcade cabinet", "games tech retro dark", "loud", "#141414+#FFE14D #10231C+#5CF08A", "jersey-10 vt323", "sharp thick flat grid normal", "a high score line of three letters"],
  ["Board game box", "games kids community playful retro", "play", "#C93C2C+#E8C547 #1E7B6B+#F29E4C", "concert-one chango", "soft thick flat plain normal", "a path of fields winds through the page"],
  ["Dungeon map", "games learning dark retro", "warm", "#5A3E2B+#C9A35B #2B3A34+#D3C29A", "grenze-gotisch im-fell-english", "sharp thin flat grid normal", "rooms on squared paper open as people go on"],
  ["Playing cards", "games culture elegant bold", "quiet", "#B3202C+#F3EBDD #1B1B1B+#C8372D", "playfair-display limelight", "soft thin lifted plain normal", "things are dealt as cards that turn over"],
  ["Wooden toy chest", "kids games home natural", "play", "#D9803A+#5B9AA0 #C9483B+#A7C080", "titan-one gabarito", "round none flat plain normal", "blocks stack up into the picture"],
  ["Bedtime story", "kids personal cosy calm dark", "play", "#24405E+#F6D68B #4A5C8A+#F4C7A1", "fredoka literata", "round none flat plain airy", "a moon that moves across the page as time passes"],
  ["Crayon box", "kids learning craft playful", "play", "#E8472B+#2B8CC4 #4CA64C+#F6C531", "gaegu grandstander", "round thick flat paper normal", "waxy scribbles colour in what is done"],
  ["Dinosaur dig", "kids learning nature playful", "play", "#7A9A3A+#E8A04C #B5673A+#5FA8A0", "lilita-one titan-one", "round thick flat plain normal", "bones come out of the sand piece by piece"],
  ["Cherry ribbon diary", "personal beauty cute cosy", "play", "#E27D8C+#F8E3DA:soft #D9596A+#F6D9C9:soft", "grandstander caveat", "round thin flat dots normal", "a ribbon bookmark hangs over the page of today"],
  ["Cloud and cocoa", "personal cosy cute calm", "play", "#8FB6CF+#F1D9C4:soft #B08968+#F0DDCB:soft", "baloo-2 gaegu", "round none lifted plain airy", "a mug whose steam forms the word of the day"],
  ["Strawberry stationery", "personal learning cute kids", "play", "#E8697A+#A8CFA0:soft #F08A7B+#FBE3A8:soft", "fredoka gaegu", "round thin flat grid normal", "tiny seeds count what is done"],
  ["Pocket diary 1984", "personal work retro", "play", "#1F8A8A+#F2C14E #C8453B+#8CC0C9", "vt323 righteous", "soft thick flat grid dense", "a ring binding down the middle with index tabs"],
  ["Letters to a friend", "personal culture calm retro", "quiet", "#4A5A78+#E8D3BF #7C4B3E+#D7DCCB", "caveat special-elite", "sharp thin flat paper airy", "an envelope opens to show the newest one"],
  ["Slow morning", "personal health calm minimal", "quiet", "#C08A5B+#EFE2D0 #7E9A92+#F0DBC6", "literata hanken-grotesk", "round none flat plain airy", "light moves over the page with the hour"],
  ["Big clear letters", "health home community sober", "quiet", "#0F4C75+#FBE7B2 #7A2E1D+#E8EFE2", "atkinson-hyperlegible bitter", "soft thick flat plain airy", "the one next thing in the largest words on the page"],
  ["Concrete and moss", "home work nature minimal bold", "quiet", "#4F574F+#A7B88A #6C6A64+#D88C4A", "syne hanken-grotesk", "sharp none flat plain airy", "one heavy block carries the title, moss grows in its joints"],
  ["Neon ramen alley", "food tech games dark bold", "loud", "#101418+#FF4D4D #11151C+#33D6C5", "chakra-petch bungee", "soft thin flat plain dense", "upright signs stacked along one side"],
  ["Orbit control room", "tech dark bold", "loud", "#0E1A24+#FF9F1C #101A14+#C9F04D", "orbitron space-mono", "soft thin flat grid dense", "a round screen with the main thing in the middle"],
];

const loose = (value: string): Colours => {
  const [hexes, strength = "normal"] = value.split(":");
  const [main, second] = hexes.split("+");
  return { main, second, strength: strength as Colours["strength"] };
};
const optionsOf = (row: (typeof ROWS)[number]) => {
  const [, , tone, colours, fonts] = row;
  // Also the faces of the next world of this tone: neighbours in the list are alike.
  const alike = ROWS.filter((other) => other[2] === tone);
  const next = alike[(alike.indexOf(row) + 1) % alike.length];
  return {
    // Each pair also the other way round: a red page with cream, or a cream one with red.
    colours: colours.split(" ").map(loose).flatMap((one) => [one, { ...one, main: one.second!, second: one.main }]),
    fonts: `${fonts} ${next[4]}`.split(" ") as FontPairName[],
  };
};

/** Skeletons that hold for the subject, or for a look they name, in every world: a chat is a chat. Website, then app; the first row with any that matches. */
const JOBS: [words: RegExp, site: DesignKitName[], app: DesignKitName[]][] = [
  [/\b(?:large print|(?:big|large|huge) (?:text|letters|print|buttons?)|elderly|seniors|grand(?:ma|pa|mother|father)|confused|medicines?|pills?)\b/i, ["large-print", "sober-site"], ["large-print"]],
  // Looks they name.
  [/\b(?:pixel(?:ated| art)?|arcade|8-?bit|retro gam(?:e|ing))\b/i, [], ["arcade"]],
  [/\b(?:newspaper|broadsheet|editorial)\b/i, ["front-page"], ["front-page"]],
  [/\b(?:(?:neo-?)?brutalis[tm]|poster|punk|loud)\b/i, ["loud-poster"], ["loud-poster"]],
  [/\b(?:luxur(?:y|ious)|elegant|high-?end|upscale)\b/i, ["quiet-luxury"], []],
  [/\b(?:kids?|child(?:ren)?|toddlers?|(?:son|daughter),?(?: who)?(?: is)? [2-9]\b|(?:[2-9]|two|three|four|five|six|seven|eight|nine)[- ]years?[- ]olds?)\b/i, ["bright-shop", "drawn-site", "sticker-book"], ["big-buttons", "arcade", "sticker-book"]],
  [/\b(?:cute\w*|kawaii|coquette|stickers?|scrap ?book)\b/i, ["sticker-book", "drawn-site", "bright-shop"], ["sticker-book", "small-drawings", "colour-blocks"]],
  [/\b(?:wedding|invitation|rsvp|birthday party|housewarming)\b/i, ["invitation", "photo-names"], ["invitation"]],
  [/\b(?:law(?:yers?| firm| office)?|legal|clinic|doctors?|dentists?|notary|accountants?|insurance|funeral|therapists?)\b/i, ["sober-site", "front-page", "quiet-luxury", "fixed-side"], ["warm-dashboard", "side-panel", "clean-table", "booking-board"]],
  [/\b(?:software|saas|startup|developers?|api)\b/i, ["software-site", "loud-poster", "front-page", "bright-shop"], ["step-list", "warm-dashboard", "side-panel", "clean-table"]],
  [/\b(?:hotel|hostel|rooms|guest ?house|holiday homes?|real estate)\b/i, ["photo-market", "photo-names", "quiet-luxury", "drawn-site", "front-page", "bright-shop", "fixed-side", "action-tiles"], ["booking-board", "photo-market"]],
  [/\b(?:news|magazine|blog|newsletter)\b/i, ["front-page", "photo-names", "loud-poster", "quiet-luxury", "fixed-side"], ["quiet-page", "photo-feed", "ribbon-rows"]],
  [/\b(?:portfolio|photograph\w*|gallery|exhibition)\b/i, ["photo-names", "quiet-luxury", "front-page", "loud-poster", "photo-market", "drawn-site", "bright-shop", "fixed-side", "action-tiles"], ["photo-feed", "photo-market"]],
  [/\b(?:chat(?:bot)?|messag(?:es|ing|er)|assistant)\b/i, [], ["friendly-chat"]],
  [/\b(?:book(?:ing|ings)|appointments?|reservations?|rota|shifts?)\b/i, [], ["booking-board", "warm-dashboard", "clean-table"]],
  [/\b(?:orders|inventory|stock|admin|invoices?|warehouse)\b/i, [], ["clean-table", "side-panel", "warm-dashboard"]],
  [/\b(?:crm|clients?|customers?|leads|patients|recruit\w*)\b/i, [], ["side-panel", "clean-table", "warm-dashboard"]],
  [/\b(?:podcasts?|radio|playlists?|(?:music|audio) player)\b/i, [], ["retro-dial", "colour-blocks"]],
  [/\b(?:deploy\w*|builds?|logs|pipelines?|monitor\w*|incidents?)\b/i, [], ["step-list", "clean-table", "plain-numbers"]],
  [/\b(?:games?|quests?|quiz\w*|flashcards?)\b/i, [], ["arcade", "big-buttons", "colour-blocks"]],
  [/\b(?:anxi\w+|panic attacks?|stress(?! ?test)|calm\w*|(?:can'?t|cannot|cant) (?:sleep|focus))\b/i, [], ["calm-step", "small-drawings"]],
  [/\b(?:journal|diary|notes?|writ(?:e|ing)|dreams)\b/i, [], ["quiet-page", "sticker-book", "small-drawings", "photo-feed"]],
  [/\b(?:budget\w*|expenses?|money|savings?|sales|profit|invest\w*)\b/i, [], ["plain-numbers", "colour-blocks", "warm-dashboard"]],
  [/\b(?:workouts?|gym|training|sessions?)\b/i, [], ["night-lime", "ribbon-rows", "colour-blocks", "warm-dashboard"]],
  [/\b(?:feed|social|share|travel log|restaurants? i)\b/i, [], ["photo-feed", "photo-market"]],
  [/\b(?:flights?|trains?|weather|departures?)\b/i, [], ["living-scene", "colour-blocks", "ribbon-rows"]],
  [/\b(?:recipes?|plants?|collection|books|wardrobe)\b/i, [], ["small-drawings", "photo-feed", "quiet-page", "colour-blocks", "photo-market"]],
];
/** Skeletons for all other subjects, by the tone of the world. Website, then app. */
const TONE_KITS: Record<Tone, [site: DesignKitName[], app: DesignKitName[]]> = {
  quiet: [["quiet-luxury", "photo-names", "front-page", "photo-market", "drawn-site", "sober-site", "fixed-side", "price-board", "day-programme"], ["plain-numbers", "ribbon-rows", "warm-dashboard", "small-drawings"]],
  loud: [["loud-poster", "bright-shop", "photo-names", "drawn-site", "action-tiles", "price-board", "day-programme"], ["colour-blocks", "night-lime", "ribbon-rows"]],
  warm: [["drawn-site", "photo-market", "bright-shop", "front-page", "photo-names", "price-board", "fixed-side", "action-tiles", "day-programme"], ["small-drawings", "warm-dashboard", "colour-blocks", "ribbon-rows"]],
  play: [["bright-shop", "drawn-site", "sticker-book", "loud-poster", "action-tiles", "price-board"], ["small-drawings", "colour-blocks", "sticker-book", "ribbon-rows"]],
};

const hash = (text: string) => {
  let sum = 2166136261;
  for (const letter of text) sum = Math.imul(sum ^ letter.charCodeAt(0), 16777619);
  sum = Math.imul(sum ^ (sum >>> 15), 2246822507);
  sum = Math.imul(sum ^ (sum >>> 13), 3266489909);
  return (sum ^ (sum >>> 16)) >>> 0;
};
/** Turned down before the word: "nothing cute". */
const asks = (words: string, pattern: RegExp) =>
  words.split(/[.!?;\n]|\bbut\b/i).some((clause) => { const at = clause.search(pattern); return at >= 0 && !NEGATION.test(clause.slice(0, at)); });
const keysIn = (words: string, table: Record<string, RegExp>) => Object.keys(table).filter((key) => asks(words, table[key]));

/** A public page, not a tool: "website to track my habits" and "website where I note my dreams" are apps. */
const LANDING = /\b(?:landing|home) ?page\b/i;
const WEBSITE = /\bweb ?(?:site|page)\b|(?<!\b(?:construction|building|job|camp|on|off)[- ])\bsite\b/i;
const TOOL = new RegExp([
  /\b(?:dashboard|track(?:er|ing)?|admin|manag(?:e|er|ing)|crm)\b/,
  /\b(?:journal|diary|planner|reminders?|to-?do list|checklist)\b(?! (?:shop|store|brand|business|club|company|magazine))/,
  /\b(?:to|(?:where|so) (?:i|we)(?: can| could)?) (?:write|note|log|plan|keep|save|remember|remind|organi[sz]e|practi[sc]e|learn|study|count|check|tick)\b/,
].map(({ source }) => source).join("|"), "i");
export const isSite = (words: string) => asks(words, LANDING) || (asks(words, WEBSITE) && !TOOL.test(words));

/** The colour a shade warmer or cooler, lighter or deeper: two postcards are not printed in the same red. */
const shade = (hex: string, seed: string) => {
  const [r, g, b] = hex.slice(1).match(/../g)!.map((part) => parseInt(part, 16) / 255);
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [range, light] = [max - min, (max + min) / 2];
  // Greys, black and cream get no hue, which would only make them dirty.
  if (range < 0.12) {
    const step = (hash(`${seed}:${hex}:light`) % 13) - 6;
    return `#${[r, g, b].map((part) => Math.round(Math.min(250, Math.max(8, part * 255 + step))).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  }
  const hue = ((max === r ? (g - b) / range + 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4) * 60) % 360;
  const turn = (hash(`${seed}:${hex}:hue`) % 21) - 10;
  // Blues only turn back towards green: nobody asked for purple.
  const turned = (hue + (hue > 200 && hue < 345 ? -Math.abs(turn) : turn) + 360) % 360;
  const saturation = range / (1 - Math.abs(2 * light - 1));
  const lit = Math.min(0.92, Math.max(0.1, light + ((hash(`${seed}:${hex}:light`) % 9) - 4) / 100));
  const reach = saturation * Math.min(lit, 1 - lit);
  const part = (at: number) => { const k = (at + turned / 30) % 12; return Math.round((lit - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, "0"); };
  return `#${part(0)}${part(8)}${part(4)}`.toUpperCase();
};

/** A row as a whole style: for this seed one of its colours and faces, and `kit` as the skeleton. */
const dress = (row: (typeof ROWS)[number], seed: string, kit: DesignKitName): StyleWorld => {
  const [name, suits, tone, , , parts, signature] = row;
  const { colours, fonts } = optionsOf(row);
  const colour = colours[hash(`${seed}:${name}:colours`) % colours.length];
  const [corners, lines, depth, texture, space] = parts.split(" ") as [Style["corners"], Style["lines"], Style["depth"], Style["texture"], Style["space"]];
  // Half of them on a page in their own colour: "normal" leaves it nearly white, and then most apps look alike. Quiet ones stay calm.
  const strength = colour.strength === "normal" && tone !== "quiet" && hash(`${seed}:${name}:page`) % 2 === 0 ? "strong" : colour.strength;
  return {
    name, kit, colours: { ...colour, main: shade(colour.main, seed + name), strength }, fonts: fonts[hash(`${seed}:${name}:fonts`) % fonts.length],
    corners, lines, depth, texture, space, signature, suits: suits.split(" "), tone,
  };
};

/** Skeletons that are built around photos: without any they become random pictures or empty blocks. */
const NEEDS_PHOTOS: readonly DesignKitName[] = ["photo-names", "photo-market", "photo-feed", "quiet-luxury"];
const HAS_PHOTOS = /\b(?:photo\w*|pictures?|pics?|images?)\b/i;
/** The skeletons for these words in a world of this tone. */
const kitsFor = (words: string, tone: Tone): DesignKitName[] => {
  const kind = isSite(words) ? 0 : 1;
  const job = JOBS.map(([pattern, ...kits]) => ({ pattern, kits: kits[kind] })).find(({ pattern, kits }) => kits.length > 0 && asks(words, pattern));
  const kits = job?.kits ?? TONE_KITS[tone][kind];
  const without = asks(words, HAS_PHOTOS) ? kits : kits.filter((kit) => !NEEDS_PHOTOS.includes(kit));
  return without.length > 0 ? without : kits;
};
/** The colours of the words instead of the world's, and its own ones soft where the words want that. */
const inWords = (world: StyleWorld, words: string): StyleWorld => {
  const named = coloursInWords(words);
  return { ...world, colours: named ?? (wantsSoft(words) ? { ...world.colours, strength: "soft" } : world.colours) };
};

/** The world somebody picked on a card, with a skeleton for their words. */
export const worldNamed = (name: string, words: string, seed: string): StyleWorld | null => {
  const row = ROWS.find(([own]) => own === name);
  if (!row) return null;
  const kits = kitsFor(words, row[2]);
  return inWords(dress(row, seed, kits[hash(`${seed}:${name}:kit`) % kits.length]), words);
};

/** Style worlds as wide as people's taste. Pure data: also for cards in the browser. */
export const STYLE_WORLDS: readonly StyleWorld[] = ROWS.map((row) => dress(row, "", TONE_KITS[row[2]][0][0]));

/**
 * `count` different worlds for these words, another choice for every `seed`. Fitting ones first; at least a third are a
 * surprise that still suits. `recent` holds the names, kits and fonts of the person's last projects: those worlds stay
 * out, their kits and fonts as far as others are left. Colours the words name, and "soft", go into every world.
 */
export const worldsFor = (words: string, seed: string, recent: readonly string[] = [], count = 6): StyleWorld[] => {
  const [subjects, feels] = [keysIn(words, SUBJECTS), keysIn(words, FEELS)];
  const sober = SOBER.test(words);
  if (sober) subjects.push("sober");
  const soft = wantsSoft(words);
  const score = (row: (typeof ROWS)[number]) => {
    const suits = row[1].split(" ");
    return feels.filter((feel) => suits.includes(feel)).length * 2 + (subjects.some((subject) => suits.includes(subject)) ? 1 : 0);
  };
  const all = ROWS.filter(([name, , tone]) => !recent.includes(name) && (feels.length > 0 || !(sober || soft) || tone === "quiet" || tone === "warm"))
    .map((row) => ({ row, score: score(row), at: hash(`${seed}:${row[0]}`) })).sort((a, b) => a.at - b.at);
  const best = Math.max(...all.map(({ score: value }) => value));
  const fitting = all.filter(({ score: value }) => value > 0 && value >= best - 1).sort((a, b) => b.score - a.score);
  const others = all.filter((one) => !fitting.includes(one));
  const chosen: StyleWorld[] = [];
  const take = (from: typeof all, most: number) => {
    // First only what differs in face and colour from those already there, then anything.
    for (const strict of [true, false]) for (const { row } of from) {
      if (chosen.length >= most) return;
      if (chosen.some(({ name }) => name === row[0])) continue;
      const kits = kitsFor(words, row[2]);
      const start = hash(`${seed}:${row[0]}:kit`) % kits.length;
      const turned = [...kits.slice(start), ...kits.slice(0, start)];
      const world = dress(row, seed, turned.find((kit) => !recent.includes(kit) && !chosen.some((one) => one.kit === kit)) ?? turned.find((kit) => !recent.includes(kit)) ?? turned[0]);
      const other = optionsOf(row).fonts.find((fonts) => !recent.includes(fonts));
      if (recent.includes(world.fonts) && other) world.fonts = other;
      if (strict && (recent.includes(world.fonts) || chosen.some(({ fonts, colours }) => fonts === world.fonts || colours.main === world.colours.main))) continue;
      chosen.push(world);
    }
  };
  take(fitting, Math.ceil((count * 2) / 3));
  take(others, count);
  take(all, count);
  return chosen.map((world) => inWords(world, words));
};

const MAX_NAME = 60;
/** The longest free line; it is somebody's text and goes into a prompt as data. */
export const MAX_SIGNATURE = 160;
const line = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[<>`"{}\s]+/g, " ").trim().slice(0, max) : "");
const oneOf = <Part extends string>(value: unknown, parts: readonly Part[]) => parts.find((part) => part === value);
const isHex = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

/**
 * The model's answer, or a world somebody picked, within the limits: every bad part comes from the first world.
 * Null only when there is nothing to build on. A kit in `recentKits` gives way to one the worlds offer.
 */
export const parseStyle = (value: unknown, worlds: readonly StyleWorld[], recentKits: readonly string[] = []): Style | null => {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const base = worlds[0] ?? STYLE_WORLDS.find(({ name }) => name === raw.name);
  if (!base) return null;
  const { main, second, strength } = (raw.colours ?? {}) as Record<string, unknown>;
  const kit = isPickableKit(raw.kit) ? raw.kit : base.kit;
  return {
    name: line(raw.name, MAX_NAME) || base.name,
    kit: (recentKits.includes(kit) && worlds.find((world) => !recentKits.includes(world.kit))?.kit) || kit,
    colours: isHex(main) ? { main: main.toUpperCase(), ...(isHex(second) ? { second: second.toUpperCase() } : {}), strength: oneOf(strength, ["soft", "normal", "strong"] as const) ?? "normal" } : base.colours,
    fonts: typeof raw.fonts === "string" && Object.hasOwn(FONT_PAIRS, raw.fonts) ? (raw.fonts as FontPairName) : base.fonts,
    corners: oneOf(raw.corners, CORNERS) ?? base.corners,
    lines: oneOf(raw.lines, LINES) ?? base.lines,
    depth: oneOf(raw.depth, DEPTHS) ?? base.depth,
    texture: oneOf(raw.texture, TEXTURES) ?? base.texture,
    space: oneOf(raw.space, SPACES) ?? base.space,
    signature: line(raw.signature, MAX_SIGNATURE) || base.signature,
  };
};
