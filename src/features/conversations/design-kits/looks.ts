import { clausesOf, sidesOf } from "./colour-words";
import { ROWS } from "./worlds";
import type { Row } from "./worlds/row";

/** Words that say nothing about a look. */
const FILLER = new Set(("a an and are as at be but by for from has have i in is it its me my of on or our so that the their them they this to us we with you your he she his her him who which what when where how " +
  "app apps application website websites site sites page pages web webpage homepage landing online digital tool program make makes made making build built create want wants wanted need needs like likes look looks looking feel feels feeling style styled styles stylish theme themed themes vibe vibes design designed designs aesthetic inspired kind sort type something thing things stuff " +
  "please can could would should will really very much more most some any all lot lots bit little just also only even maybe good nice great cool best new one two three first every day days people person user users someone everybody friends friend " +
  "show shows see put get gets give use used using add keep where there here not no never without into over under about after before between out up down off than then too").split(" "));
/** "Neo-brutalist" and "neobrutalism" are one word, as are "flower" and "flowers". */
const stem = (word: string) => {
  const root = word.replace(/(?:istic|ists?|isms?|ique|ical|ic|ish|ness|ful)$/, "").replace(/ies$/, "y").replace(/(?<!s)s$/, "").replace(/(?<=\w{4})(?:ing|ed)$/, "").replace(/(?<=\w{3})[ey]$/, "");
  return root.length > 2 ? root : word;
};
const wordsIn = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}|['’]/gu, "").replace(/\b(neo|sci|steam|cyber|vapou?r|synth|see)[- ](?=\w)/g, "$1").replace(/colour/g, "color").replace(/\bold[- ]?fashioned\b/g, "old").replace(/\bhand[- ](?=\w)/g, "hand").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const stemsOf = (text: string) => wordsIn(text).filter((word) => !FILLER.has(word)).map(stem);

/** `sure`: nobody says it by chance, unlike "terminal", "wood look" or "split in two". */
interface Entry { row: Row; names: { stems: string[]; sure: boolean }[]; stems: Set<string> }
const LIBRARY: Entry[] = ROWS.map((row) => {
  const [names, says = ""] = (row[7] ?? "").split("|");
  return { row, names: names.split(",").map((name) => { const own = stemsOf(name); return { stems: own, sure: own.length > 1 || /(?:ist|ism|core|punk|wave)\b/.test(name) }; }).filter(({ stems }) => stems.length > 0), stems: new Set([row[0], names, says].flatMap(stemsOf)) };
});
/** In how many looks a word stands: a rare one says more. */
const COUNT = new Map<string, number>();
for (const { stems } of LIBRARY) for (const one of stems) COUNT.set(one, (COUNT.get(one) ?? 0) + 1);
const weight = (one: string) => Math.log(LIBRARY.length / (COUNT.get(one) ?? LIBRARY.length)) / 3;
const NAME_WORDS = new Set(LIBRARY.flatMap(({ names }) => names.flatMap(({ stems }) => stems)).filter((one) => one.length > 4));

/** One letter wrong, missing, too many, or two swapped. */
const nearly = (a: string, b: string) => {
  if (a[0] !== b[0] || Math.abs(a.length - b.length) > 1) return false;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at++;
  const [restA, restB] = [a.slice(at), b.slice(at)];
  return restA.slice(1) === restB || restA === restB.slice(1) || restA.slice(1) === restB.slice(1) || (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2));
};
/** "Minimlist" is meant as "minimalist". Only for long words nobody here uses, and only towards names of looks. */
const corrected = (one: string) => (one.length < 5 || COUNT.has(one) ? one : [...NAME_WORDS].find((name) => nearly(one, name)) ?? one);

const holds = (stems: string[], name: string[]) => stems.some((_, at) => name.every((one, index) => stems[at + index] === one));
/** Words that make the ones beside them words about looks. A florist is not one. */
const ABOUT_LOOKS = /\b(?:like|look(?:s|ing)?|styles?|styled|vibes?|feel(?:s|ing)?|themed?|aesthetics?|inspired|design(?:ed)?|\w+(?:core|punk|wave|ism)|(?:minimal|maximal|brutal|modern|futur|cub|surreal|constructiv|expression)ist)\b/i;

/** What one or two words about the subject are worth together: less than a feeling, so that a law firm has more than the two looks that say "law". */
const SUBJECT_MOST = 0.9;

/** How well each look answers the words. `named`: they call it by its name. */
export interface Match { row: Row; score: number; named: boolean }
/**
 * `words`: all the person wrote, mostly about what is built. `look`: only what they said about how it looks, in plain
 * English, if somebody has read it out for them. Looks they turn down are left out.
 */
export const matchLooks = (words: string, look = ""): Match[] => {
  const said = clausesOf(words).map(({ text }) => ({ ...sidesOf(text), strong: ABOUT_LOOKS.test(text) }));
  if (look) said.push({ wanted: look, refused: "", strong: true });
  const [clauses, refused] = [said.map(({ wanted, strong }) => ({ stems: stemsOf(wanted).map(corrected), strong })), said.map(({ refused: no }) => stemsOf(no).map(corrected))];
  const wanted = new Map<string, number>();
  for (const { stems, strong } of clauses) for (const one of stems) wanted.set(one, Math.max(wanted.get(one) ?? 0, strong ? 1 : 0.35));
  return LIBRARY.flatMap(({ row, names, stems }) => {
    if (names.some((name) => refused.some((clause) => holds(clause, name.stems)))) return [];
    const named = names.some((name) => clauses.some((clause) => (name.sure || clause.strong) && holds(clause.stems, name.stems)));
    const hits = [...wanted].filter(([one]) => stems.has(one)).map(([one, share]) => ({ share, worth: share * weight(one) }));
    const sum = hits.reduce((all, { worth }) => all + worth, 0);
    const onlySubject = hits.length < 3 && hits.every(({ share }) => share < 1);
    return [{ row, score: (named ? 6 : 0) + (onlySubject ? Math.min(SUBJECT_MOST, sum) : sum), named }];
  });
};
