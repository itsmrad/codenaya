import { NEGATION } from "./colour-words";

/** The same number for the same text, spread evenly. */
export const hash = (text: string) => {
  let sum = 2166136261;
  for (const letter of text) sum = Math.imul(sum ^ letter.charCodeAt(0), 16777619);
  sum = Math.imul(sum ^ (sum >>> 15), 2246822507);
  sum = Math.imul(sum ^ (sum >>> 13), 3266489909);
  return (sum ^ (sum >>> 16)) >>> 0;
};
/** Turned down before the word: "nothing cute". */
export const asks = (words: string, pattern: RegExp) =>
  words.split(/[.!?;\n]|\bbut\b/i).some((clause) => { const at = clause.search(pattern); return at >= 0 && !NEGATION.test(clause.slice(0, at)); });
/** "No dark mode", "nothing dark", "not too dark". */
export const refusesDark = (words: string) => /\b(?:no|not|nothing|never|without|hate|don'?t (?:like|want))(?: \w+){0,2} (?:dark|black|gloomy)\b/i.test(words);
export const keysIn = (words: string, table: Record<string, RegExp>) => Object.keys(table).filter((key) => asks(words, table[key]));

export const SUBJECTS: Record<string, RegExp> = {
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
export const FEELS: Record<string, RegExp> = {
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
  romantic: /\b(?:romantic\w*|in love|tender)\b/i,
  mysterious: /\b(?:myster\w+|mystic\w*|spooky|haunted|eerie|witch\w*|occult|noir)\b/i,
  futuristic: /\b(?:futur\w+|sci-?fi|science fiction|space ?(?:ship|age)|cyber\w*|high-?tech)\b/i,
  luxurious: /\b(?:luxur\w+|high-?end|exclusive|opulent|gold(?:en)? and black|black and gold)\b/i,
  funny: /\b(?:funny|humou?r\w*|silly|goofy|absurd|weird|joke)\b/i,
  nostalgic: /\b(?:nostalgi\w+|childhood|(?:good )?old (?:days|times)|grand(?:ma|pa|mother|father)'?s)\b/i,
  energetic: /\b(?:energ\w+|dynamic|fast|power(?:ful)?|exciting|vibrant|hype)\b/i,
  serious: /\b(?:serious|trust\w*|credible|official|reliable|professional)\b/i,
  dreamy: /\b(?:dreamy|dream-?like|magic\w*|fairy\w*|ethereal|misty|whimsical)\b/i,
  minimal: /\b(?:minimal\w*|simple look|swiss|plain (?:look|design)|scandinavian|nordic)\b/i,
};
/** Where a loud or childish surprise would be an insult. */
export const SOBER = /\b(?:law(?:yers?)?|legal|attorneys?|solicitors?|clinic|doctors?|dentists?|funeral|therap\w+|bank\w*|insurance|accountants?|tax(?:es)?|notary|stress|anxiety|sleep|grief)\b/i;

/** A public page, not a tool: "website to track my habits" and "website where I note my dreams" are apps. */
const LANDING = /\b(?:landing|home) ?page\b|\bportfolio\b(?! (?:track|app|manag|value|balance|of (?:stocks|shares|funds)))/i;
const WEBSITE = /\bweb ?(?:site|page)\b|(?<!\b(?:construction|building|job|camp|on|off)[- ])\bsite\b/i;
const TOOL = new RegExp([
  /\b(?:dashboard|track(?:er|ing)?|admin|manag(?:e|er|ing)|crm)\b/,
  /\b(?:journal|diary|planner|reminders?|to-?do list|checklist)\b(?! (?:shop|store|brand|business|club|company|magazine))/,
  /\b(?:to|(?:where|so) (?:i|we)(?: can| could)?) (?:write|note|log|plan|keep|save|remember|remind|organi[sz]e|practi[sc]e|learn|study|count|check|tick)\b/,
].map(({ source }) => source).join("|"), "i");
export const isSite = (words: string) => asks(words, LANDING) || (asks(words, WEBSITE) && !TOOL.test(words));
