/** How the project's own code names other files. No Node modules here: the browser reads imports too (the Map). */

/** Drops line and block comments, leaving string literals (which may contain them) intact. */
export const stripComments = (text: string) =>
  text.replace(
    /("(?:\\.|[^"\\\n\r])*"|'(?:\\.|[^'\\\n\r])*'|`(?:\\.|[^`\\])*`)|(?<!:)\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (match, string: string | undefined) => string ?? "",
  );

export const isLocal = (target: string) => target.startsWith("./") || target.startsWith("../");

export const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
// `from` counts only after an import/export clause, not in UI copy like "Open from" (#858).
// The clause is spelled out (`D, { a } from`, `* as ns from`) rather than scanned up to
// `from`, which is quadratic on big ASI-style files. To stay linear on malformed input too,
// no two `\s*` touch and `{…}` stops at the next brace. UI copy like `export from "Settings"`
// still matches; rare enough to leave.
export const IMPORT_SPECIFIER =
  /(?:\b(?:import|export)\b\s*(?:(?:type|source)\s+)?(?:[\w$]+\s*(?:,\s*)?)?(?:\{[^{}]*\}\s*|\*\s*(?:as\s+[\w$]+\s*)?)?\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["'`]([^"'`\n]+)["'`]/g;

/** `./x` and `../x` as named in the file `from`, as a project path. */
const joinLocal = (from: string, target: string) => {
  const parts = from.split("/").slice(0, -1);
  for (const part of target.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === ".." && parts.length > 0 && parts.at(-1) !== "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
};

export const RESOLVE_SUFFIXES = [
  "",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  "/index.ts",
  "/index.tsx",
  "/index.js",
  "/index.jsx",
];

/**
 * Project paths a local specifier may name: relative, or `@/` for `src/` (or
 * the root). A `.js` specifier may name its TypeScript source, as in Vite and
 * TypeScript's bundler resolution. Null for anything else, including
 * template-literal and glob imports, which name no single file.
 */
export const localCandidates = (from: string, specifier: string): string[] | null => {
  const bare = specifier.split(/[?#]/)[0];
  if (/\$\{|\*/.test(bare)) return null;
  const targets = isLocal(bare)
    ? [joinLocal(from, bare)]
    : bare.startsWith("@/")
      ? [`src/${bare.slice(2)}`, bare.slice(2)]
      : null;
  return targets?.flatMap((target) => {
    const ts = target.replace(/\.([cm]?)js(x?)$/, ".$1ts$2");
    return ts === target ? [target] : [target, ts];
  }) ?? null;
};
