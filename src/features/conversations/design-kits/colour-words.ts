/**
 * Everyday colour words, for when no model has read the request. English, and
 * Hindi and Bengali in Latin letters where a word can hardly mean anything else.
 */

/** The colour somebody means, how much of it they want, and a second one when they named two. */
export type Colours = { main: string; strength: "soft" | "normal" | "strong"; second?: string };

/** Always a colour, unless a thing follows (NOT_A_COLOUR). Longer names first. */
const COLOURS: [names: string, hex: string][] = [
  ["neon green", "#39FF14"], ["neon pink", "#FF2E93"], ["neon yellow", "#E6FF00"], ["neon blue", "#1FB6FF"], ["neon orange", "#FF6B1A"],
  ["(?:baby|powder|blush|ballet|candy ?floss|cotton candy) pink|blush", "#F4C2CB"], ["(?:hot|shocking|barbie) pink", "#FF4FA0"], ["(?:rose|salmon) pink", "#F29CA8"],
  ["rose ?gold", "#D9A08F"], ["pink(?:ish)?|gulabi|golapi", "#F484AD"], ["fuchsia|magenta", "#D6249F"],
  ["(?:sky|baby|light|powder|ice|pastel) ?blue|asmani|aasmani", "#8CCBEE"], ["(?:navy|midnight|dark|deep)(?: ?blue)|navy", "#1F3A63"], ["(?:royal|cobalt|electric) blue", "#2456D6"],
  ["turquoise|aqua(?:marine)?", "#3FC4C0"], ["teal|petrol", "#14746F"], ["blu(?:e|ish)|neela", "#2F74D0"],
  ["mint(?:y)? green|mint blue", "#A9E2C6"], ["(?:sage|olive|moss) green", "#93A580"], ["(?:forest|bottle|dark|emerald|hunter) green", "#1E5B3C"], ["lime green", "#A6D92F"],
  ["emerald", "#13855A"], ["green(?:ish)?|sobuj", "#4FA35A"],
  ["maroon|burgundy|bordeaux|oxblood|khoyeri", "#7B1F2E"], ["terracotta", "#C4653F"], ["crimson|scarlet", "#C3172F"], ["red(?:dish)?|laal", "#D2342E"],
  ["mustard(?: yellow)?", "#D9A520"], ["yellow(?:ish)?|peela|holud", "#FFD43B"], ["golden", "#D4A62A"], ["orange(?:ish)?", "#F5842A"], ["apricot", "#F9BE91"],
  ["lilac|wisteria", "#CDB2E3"], ["lavend[ae]r", "#CFC3EE"], ["mauve", "#C9A0C4"], ["periwinkle", "#A9B1EC"], ["aubergine|eggplant", "#4B2445"],
  ["purpl(?:e|ish)|violet|baingani|jamuni|beguni", "#7E46B0"], ["indigo", "#4A3BA8"],
  ["beige|off-?white", "#EBDFC9"], ["taupe", "#B7A797"], ["brown(?:ish)?", "#7C5236"], ["gr[ae]y(?:ish)?", "#8B8B8B"], ["whit(?:e|ish)|safed", "#FFFFFF"], ["black|kaala", "#141414"],
];
/** A colour only next to a word that says so: gold is also traded, cream eaten, and Neel a name. */
const MAYBE: [names: string, hex: string][] = [
  ["rose", "#E7A1AC"], ["mint", "#A9E2C6"], ["cream", "#FBF1DC"], ["ivory", "#FAF5E6"], ["peach", "#FBC5A5"], ["coral", "#FF7F66"], ["salmon", "#F79A86"],
  ["gold|sunehra|sunhera|sonali", "#D4A62A"], ["silver", "#C3C7CB"], ["sky|akashi", "#8CCBEE"], ["neel|nil|nila", "#2F74D0"], ["lal", "#D2342E"], ["hara", "#4FA35A"], ["komola|narangi", "#F5842A"],
  ["olive", "#7C7F3C"], ["sage", "#A9B89B"], ["lime", "#A6D92F"], ["lemon", "#FBE870"], ["plum", "#6E2F5F"], ["orchid", "#C77DC5"], ["cherry", "#B3152E"], ["wine", "#6B1B32"], ["rust", "#A9502A"],
  ["sand", "#E2CFA9"], ["chocolate", "#5B3726"], ["coffee|mocha", "#6D4C3A"], ["caramel", "#C08447"], ["charcoal", "#36383B"], ["sada", "#FFFFFF"], ["kala|kalo", "#141414"], ["bhura", "#7C5236"], ["amber", "#F5AE2E"],
];

const list = (names: [string, string][]) => names.map(([name]) => name).join("|");
const WORD = new RegExp(`\\b(?:(${list(COLOURS)})|(${list(MAYBE)}))\\b`, "gi");
const hexFor = (names: [string, string][], word: string) => names.find(([name]) => new RegExp(`^(?:${name})$`, "i").test(word))![1];

/** Things named with a colour word: green tea, Black Friday, a red panda, people. */
const NOT_A_COLOUR = /^['’]?s?[- ]?(?:teas?|friday|boards?|lists?|cross|energy|hous(?:e|es|ing)|collar|belts?|jack|market|noise|juice|cards?|flags?|papers?|wines?|meat|beans?|bread|rice|peppers?|onions?|cabbage|pandas?|cats?|dogs?|cars?|bikes?|women|woman|men|man|girls?|boys?|people|folks|owned|hair(?:ed)?|skin|history|community|culture|music|oil|soap|fields?|farms?|candles?|plants?|flowers?|bush|sox|sea|forest)\b/i;
const CUE_BEFORE = /\b(?:soft|light|pale|pastel|dusty|muted|warm|dark|deep|bright|shades? of|colou?rs?(?: (?:is|are|like|in))?:?|(?<!\b(?:invest|trad|deal|pay)\w*\s)in|halk[aie]|gehra)[\s-]+$/i;
const CUE_AFTER = /^[\s-]*(?:(?:ish|y)?\s*(?:colou?r|shade|tone|theme|background|palette|accents?|rang|rong)|and white|and black)/i;
const JOIN = /^\s*(?:,|&|\+|\/|-|and|aur|ar|or|with)?\s*$/i;

/** One or more words about the strength, right before the colour: "light and soft", "very pale". */
const before = (words: string) => new RegExp(`\\b(${words})(?:[\\s,-]+(?:and|very|really|soft|light|pale|pastel|gentle|warm|dark|deep|bright|bold))*[\\s-]+$`, "i");
const SOFT_BEFORE = before("soft|light|pale|pastel|gentle|muted|subtle|dusty|faded|whitish|halk[aie]");
const DEEP_BEFORE = before("dark|deep|gehra|gad(?:h|d)a");
const STRONG_BEFORE = before("neon|bright|bold|vivid|vibrant|strong|loud|intense|electric|hot|shocking");
const STRONG = /\b(?:neon|(?:bold|bright|vivid|vibrant|strong|loud|intense) (?:and \w+ )?(?:colou?rs?|look|design))\b/i;

/** For the whole wish, not one colour. "Not too dark" is one of these; its "not" turns no colour down. */
const NOT_LOUD = /\b(?:not?|nothing|isn'?t|without|never|don'?t (?:want|like)(?: it)?)(?: (?:too|so|very|that|any|anything|much|be|to))* (?:dark|bright|loud|strong|flashy|harsh|heavy|glaring|neon|saturated|intense|bold)(?:er)?(?: (?:colou?rs?|or (?:too )?(?:dark|bright|loud|flashy|strong)))*\b/gi;
const SOFT = /\b(?:soft(?:er|ly)?(?! ?(?:ware|toys?|skills?|drinks?|serve|ball|tissues?|launch))|pastels?|gentle|subtle|muted|soothing|(?:light|pale)(?:er)? (?:colou?rs?|shades?|tones?|theme)|easy on (?:the|my|her|his|their) eyes?|halk[aie] (?:rang|rong|colou?r))\b/i;
const HURTS = /\b(?:hurts?|strain\w*|tires?|burns?) (?:the |my |her |his |their )?eyes?\b/i;

export const NEGATION = /\b(?:no|not|never|don'?t|do not|without|avoid|ban|remove|replace|stop|drop|instead of|rid of|hate|less)\b/i;
const CHANGES_MIND = /\b(?:and|so|then|please|i|just|use|make)\b.*\b(?:want|like|love|prefer|use|make|give|in|it)\b/i;
const REFUSED_AFTER = /^\s*(?:colou?r|rang|rong)?\s*(?:(?:is|are) (?:not|too|ugly|horrible)|hurts?|(?:bilkul )?nah(?:i|in|ee?n?)|mat|noy|chai ?na)\b/i;
/** A comma ends a "no", unless a list with "or" goes on: "no pink, purple or red". */
const CLAUSE = /[.!?;\n]|\bbut\b|,(?!(?:\s*[\w-]+(?: [\w-]+)?,)*\s*[\w-]+(?: [\w-]+)?,?\s+n?or\b)/i;

const refused = (lead: string) => {
  const at = [...lead.matchAll(new RegExp(NEGATION.source, "gi"))].at(-1);
  return at !== undefined && !CHANGES_MIND.test(lead.slice(at.index + at[0].length));
};
const wishes = (words: string, pattern: RegExp) => words.split(CLAUSE).some((clause) => {
  const at = clause.search(pattern);
  return at >= 0 && !refused(clause.slice(0, at));
});

/** They want it quiet for the eyes, whether or not they name a colour. */
export const wantsSoft = (words: string) => words.search(NOT_LOUD) >= 0 || HURTS.test(words) || wishes(words.replace(NOT_LOUD, " "), SOFT);

const part = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
/** The colour laid over with white or black; the theme does the rest. */
const toward = (hex: string, end: 0 | 255, share: number) =>
  `#${[1, 3, 5].map((at) => Math.round(part(hex, at) * (1 - share) + end * share).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
/** Baby pink, lilac or cream: gentle by name. */
const isPastel = (hex: string) => Math.min(...[1, 3, 5].map((at) => part(hex, at))) >= 0x8c;

type Named = { hex: string; soft: boolean; strong: boolean };
const namedColours = (words: string): Named[] => words.replace(NOT_LOUD, " ").split(CLAUSE).flatMap((clause) => {
  const all = [...clause.matchAll(WORD)].map((match) => ({ word: match[0], sure: match[1] !== undefined, start: match.index, end: match.index + match[0].length }))
    .filter(({ end }) => !NOT_A_COLOUR.test(clause.slice(end)));
  const joined = (index: number, other: number) => Boolean(all[other]?.sure) && JOIN.test(clause.slice(all[Math.min(index, other)].end, all[Math.max(index, other)].start));
  return all.flatMap(({ word, sure, start, end }, index) => {
    const [lead, rest] = [clause.slice(0, start), clause.slice(end)];
    if (!sure && !CUE_BEFORE.test(lead) && !CUE_AFTER.test(rest) && !joined(index, index - 1) && !joined(index, index + 1)) return [];
    if (refused(lead) || REFUSED_AFTER.test(rest)) return [];
    const base = hexFor(sure ? COLOURS : MAYBE, word);
    const [light, deep] = [SOFT_BEFORE.test(lead), DEEP_BEFORE.test(lead)];
    return [{ hex: light && !isPastel(base) ? toward(base, 255, 0.45) : deep ? toward(base, 0, 0.45) : base, soft: light, strong: STRONG_BEFORE.test(lead) }];
  });
});

/** Cream or beige: beside another colour it is the paper, not the wish for a pastel. */
const isPaper = (hex: string) => isPastel(hex) && Math.abs(part(hex, 1) - part(hex, 5)) < 0x24;
const isWhite = (hex: string) => part(hex, 1) > 0xf5 && part(hex, 5) > 0xf5;

/** The colours these words ask for, in the order they come; null when they name none. A colour they turn down does not count. */
export const coloursInWords = (words: string): Colours | null => {
  const named = namedColours(words).filter(({ hex }, index, all) => all.findIndex((other) => other.hex === hex) === index);
  // Every page has white or a pale ground: "white and pink" is pink on white.
  const [main, second] = named.some(({ hex }) => !isWhite(hex)) ? named.filter(({ hex }) => !isWhite(hex)) : named;
  if (!main) return null;
  const strength = main.soft || wantsSoft(words) ? "soft" : main.strong || wishes(words, STRONG) ? "strong" : isPastel(main.hex) && !isWhite(main.hex) && !(second && isPaper(main.hex)) ? "soft" : "normal";
  return { main: main.hex, strength, ...(second ? { second: second.hex } : {}) };
};
