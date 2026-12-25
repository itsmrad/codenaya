import { SOURCE_FILE, stripComments } from "./import-specifiers";

type ProjectFile = { path: string; content: string };

const FROM_ZUSTAND = /\bfrom\s*["']zustand["']/;
const STORE = /\b(?:const|let)\s+(use\w+)\s*(?::[^=;]{1,200})?=\s*create\b/g;
/** A selector is short; what is longer is left alone. */
const MAX_SELECTOR = 4_000;

/** The expression that starts at `from`, with whatever stands in brackets or quotes taken out: `state.books[id] ?? []` is `state.books[] ?? []`. Null when it does not end. */
const skeletonAt = (text: string, from: number): string | null => {
  let depth = 0;
  let skeleton = "";
  for (let at = from; at < Math.min(text.length, from + MAX_SELECTOR); at++) {
    const char = text[at];
    if (/["'`]/.test(char)) {
      for (at++; at < text.length && text[at] !== char; at++) if (text[at] === "\\") at++;
      if (depth === 0) skeleton += '""';
    } else if (/[([{]/.test(char)) {
      if (depth === 0) skeleton += char;
      depth++;
    } else if (/[)\]}]/.test(char)) {
      if (depth === 0) return skeleton;
      depth--;
      if (depth === 0) skeleton += char;
    } else if (depth === 0) {
      if (char === "," || char === ";") return skeleton;
      skeleton += char;
    }
  }
  return null;
};

const NEW_VALUE = new RegExp(`^(?:${[
  String.raw`\[\]|\{\}`,
  String.raw`.*\.(?:filter|map|flatMap|slice|concat|toSorted|toReversed|toSpliced)\(\)`,
  String.raw`(?:Object\.(?:keys|values|entries|fromEntries)|Array\.from)\(\)`,
  String.raw`new (?:Set|Map|Array|Date)\(\)`,
].join("|")})$`);

/** Whether an expression can come to a list or object made on the spot. */
const makesNew = (text: string, from: number): boolean => {
  const start = from + text.slice(from, from + 200).search(/\S/);
  const skeleton = skeletonAt(text, start)?.trim().replace(/\s+/g, " ");
  if (!skeleton) return false;
  // `(…)` around all of it, as an object literal needs.
  if (/^\(\)(?: as .*)?$/.test(skeleton)) return makesNew(text, start + 1);
  // `a ?? b`, `a || b` and `c ? a : b` come to one of their parts; what stands before `?` or `&&` is only asked.
  const parts = skeleton.split(/(\?\?|\|\||&&|\?(?!\.)|:)/);
  return parts.some((part, index) =>
    index % 2 === 0 && !/^(?:\?|&&)$/.test(parts[index + 1] ?? "") && NEW_VALUE.test(part.trim().replace(/ as .*$/, "")));
};

/** A zustand older than 5 remembers what a selector gave; from 5 on, a new value each time renders without end. */
const isOldZustand = (files: ProjectFile[]) => {
  const version = files.find(({ path }) => path === "package.json")?.content.match(/"zustand"\s*:\s*"[^"\d]*(\d+)/)?.[1];
  return version !== undefined && Number(version) < 5;
};

/**
 * Names each zustand selector that gives a new list or object on every call.
 * React then renders the page again and again until it crashes, which neither the
 * type check nor the build sees. Plain text matching, for stores made with `create`
 * and selectors written in the hook's call; `useShallow(…)` is fine.
 */
export const unstableSelectors = (files: ProjectFile[]): string[] => {
  if (isOldZustand(files)) return [];
  const sources = files
    .filter(({ path }) => SOURCE_FILE.test(path) && !path.endsWith(".d.ts"))
    // `?? ([] as Book[])` reads like `?? []`.
    .map(({ path, content }) => ({ path, text: stripComments(content).replace(/\((\[\]|\{\})\s+as\s[^()]{0,200}\)/g, "$1") }));
  const hooks = new Set(sources.filter(({ text }) => FROM_ZUSTAND.test(text)).flatMap(({ text }) => [...text.matchAll(STORE)].map(([, name]) => name)));
  if (hooks.size === 0) return [];
  const call = new RegExp(String.raw`(?<![\w$.])(${[...hooks].join("|")})\(\s*(?:\([^()]{0,200}\)|[\w$]+)\s*=>`, "g");
  return sources.flatMap(({ path, text }) => [...text.matchAll(call)].flatMap((match) => {
    const body = match.index + match[0].length;
    // `=> { return …; }`, with nothing before the return.
    const block = /^\s*\{\s*return\b/.exec(text.slice(body, body + 200));
    // A block of any other shape is not read. An object is only returned from brackets.
    if (!block && /^\s*\{/.test(text.slice(body, body + 200))) return [];
    if (!makesNew(text, body + (block?.[0].length ?? 0))) return [];
    const line = text.slice(0, match.index).split("\n").length;
    return [
      `${path}, near line ${line}: the selector in ${match[1]}(…) makes a new list or object on every call, so the page renders without end and crashes. ` +
      `Pick only the stored value and do the rest outside: \`const saved = ${match[1]}((state) => state.items); const items = saved ?? [];\`. For several values, call ${match[1]} once for each or wrap the selector in useShallow from "zustand/react/shallow"`,
    ];
  }));
};
