/**
 * Parse a pasted `.env` file into key/value rows.
 *
 * The repo already serialises dotenv (`integrations/dotenv.ts`) and reads names
 * from example files (`inspect-imported-project.ts`). Neither recovers values,
 * which a paste has to do. Last duplicate wins, matching dotenv.
 */

import { isValidEnvKey } from "@/features/integrations/env-keys";

export interface EnvFileEntry {
  key: string;
  value: string;
}

export interface EnvPasteRow extends EnvFileEntry {
  replaces: boolean;
  nameError?: string;
  skipEmpty?: boolean;
}

const NAME_ERROR = "Use letters, digits and underscores only";

/** True when a paste into the name or value field is several assignments, not one value. */
export function isMultiKeyEnvPaste(text: string): boolean {
  return parseEnvFile(text).length >= 2;
}

export function isMultilineEnvValue(value: string): boolean {
  return value.includes("\n") || value.includes("\r");
}

export function emptySkipMessage(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? "1 key has no value and will be skipped"
    : `${count} keys have no value and will be skipped`;
}

export function parseEnvFile(source: string): EnvFileEntry[] {
  const text = source.replace(/^\uFEFF/, "");
  const byKey = new Map<string, string>();
  const order: string[] = [];
  let i = 0;

  const peek = () => text[i] ?? "";
  const eof = () => i >= text.length;

  const skipLineEnd = () => {
    if (peek() === "\r") i++;
    if (peek() === "\n") i++;
  };

  const skipRestOfLine = () => {
    while (!eof() && peek() !== "\n" && peek() !== "\r") i++;
  };

  while (!eof()) {
    while (peek() === " " || peek() === "\t") i++;
    if (peek() === "\r" || peek() === "\n") {
      skipLineEnd();
      continue;
    }
    if (peek() === "#") {
      skipRestOfLine();
      continue;
    }

    if (text.startsWith("export", i) && (text[i + 6] === " " || text[i + 6] === "\t")) {
      i += 6;
      while (peek() === " " || peek() === "\t") i++;
    }

    const keyStart = i;
    while (
      !eof() &&
      peek() !== "=" &&
      peek() !== " " &&
      peek() !== "\t" &&
      peek() !== "\n" &&
      peek() !== "\r"
    ) {
      i++;
    }
    const key = text.slice(keyStart, i);
    while (peek() === " " || peek() === "\t") i++;
    if (key.length === 0 || peek() !== "=") {
      skipRestOfLine();
      continue;
    }
    i++;
    let sawSpace = false;
    while (peek() === " " || peek() === "\t") {
      sawSpace = true;
      i++;
    }

    const value = sawSpace && peek() === "#" ? (skipRestOfLine(), "") : readValue();
    if (!byKey.has(key)) order.push(key);
    byKey.set(key, value);
  }

  return order.map((key) => ({ key, value: byKey.get(key) ?? "" }));

  function readValue(): string {
    const quote = peek();
    if (quote === '"' || quote === "'" || quote === "`") {
      const quoted = readQuoted(quote);
      if (quoted !== null) return quoted;
    }
    return readUnquotedLine();
  }

  function readQuoted(quote: string): string | null {
    const openedAt = i;
    i++;
    let value = "";
    let closed = false;
    if (quote === '"') {
      while (!eof()) {
        const c = peek();
        if (c === "\\") {
          i++;
          const next = peek();
          if (next === "n") value += "\n";
          else if (next === "r") value += "\r";
          else if (next === "t") value += "\t";
          else if (next === '"' || next === "\\") value += next;
          else value += `\\${next}`;
          if (!eof()) i++;
          continue;
        }
        if (c === '"') {
          i++;
          closed = true;
          break;
        }
        value += c;
        i++;
      }
    } else {
      while (!eof() && peek() !== quote) {
        value += peek();
        i++;
      }
      if (peek() === quote) {
        i++;
        closed = true;
      }
    }
    if (!closed) {
      // Missing closer: keep this line only, so later KEY=value lines still parse.
      i = openedAt;
      return null;
    }
    skipRestOfLine();
    return value;
  }

  function readUnquotedLine(): string {
    const start = i;
    skipRestOfLine();
    let raw = text.slice(start, i);
    const comment = raw.search(/\s#/);
    if (comment !== -1) raw = raw.slice(0, comment);
    return raw.trim();
  }
}

export function planEnvPasteRows(
  entries: readonly EnvFileEntry[],
  existingKeys: ReadonlySet<string>,
): EnvPasteRow[] {
  return entries.map((entry) => {
    const key = entry.key.trim();
    return {
      key,
      value: entry.value,
      replaces: existingKeys.has(key),
      nameError: isValidEnvKey(key) ? undefined : NAME_ERROR,
      skipEmpty: entry.value.length === 0 ? true : undefined,
    };
  });
}
