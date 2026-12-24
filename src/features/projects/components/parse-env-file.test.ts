import { describe, expect, it } from "vitest";

import { serialiseDotenv } from "@/features/integrations/dotenv";

import {
  emptySkipMessage,
  isMultiKeyEnvPaste,
  isMultilineEnvValue,
  parseEnvFile,
  planEnvPasteRows,
} from "./parse-env-file";

describe("parseEnvFile", () => {
  it("reads assignments and skips comments and blank lines", () => {
    expect(parseEnvFile(`
# COMMENT=ignored
API_URL=https://example.test

export TOKEN=fake-token
`)).toEqual([
      { key: "API_URL", value: "https://example.test" },
      { key: "TOKEN", value: "fake-token" },
    ]);
  });

  it("keeps equals signs inside values and strips matching quotes", () => {
    expect(parseEnvFile(`DSN=postgres://user:pw@host/db?sslmode=require&x=1
QUOTED="a=b"
SINGLE='c=d'
`)).toEqual([
      { key: "DSN", value: "postgres://user:pw@host/db?sslmode=require&x=1" },
      { key: "QUOTED", value: "a=b" },
      { key: "SINGLE", value: "c=d" },
    ]);
  });

  it("accepts CRLF line endings", () => {
    expect(parseEnvFile("FOO=one\r\nBAR=two\r\n")).toEqual([
      { key: "FOO", value: "one" },
      { key: "BAR", value: "two" },
    ]);
  });

  it("reads a quoted multi-line value such as a private key", () => {
    const pem = "-----BEGIN KEY-----\nabc\ndef\n-----END KEY-----";
    expect(parseEnvFile(`PRIVATE_KEY="${pem}"\nNEXT=ok\n`)).toEqual([
      { key: "PRIVATE_KEY", value: pem },
      { key: "NEXT", value: "ok" },
    ]);
  });

  it("lets the last duplicate key win and keeps first-seen order", () => {
    expect(parseEnvFile("K=first\nOTHER=x\nK=second\n")).toEqual([
      { key: "K", value: "second" },
      { key: "OTHER", value: "x" },
    ]);
  });

  it("keeps an invalid name so the row can show the error", () => {
    expect(parseEnvFile("BAD-KEY=fake\nGOOD=ok\n")).toEqual([
      { key: "BAD-KEY", value: "fake" },
      { key: "GOOD", value: "ok" },
    ]);
  });

  it("drops an unquoted trailing comment and honours spaces around equals", () => {
    expect(parseEnvFile("export API_KEY = fake-value # not part of the value\n")).toEqual([
      { key: "API_KEY", value: "fake-value" },
    ]);
  });

  it("unescapes a double-quoted value", () => {
    expect(parseEnvFile('NOTE="line\\nnext"\n')).toEqual([
      { key: "NOTE", value: "line\nnext" },
    ]);
  });

  it("treats an unclosed quote as one unquoted line and keeps later keys", () => {
    expect(parseEnvFile('A="abc\nB=2\nC=3\n')).toEqual([
      { key: "A", value: '"abc' },
      { key: "B", value: "2" },
      { key: "C", value: "3" },
    ]);
  });

  it("keeps unknown double-quote backslashes and only unescapes dotenv escapes", () => {
    expect(parseEnvFile('A="\\d+\\.x"\nB="line\\nnext"\nC="say \\"hi\\""\nD="a\\\\b"\n')).toEqual([
      { key: "A", value: "\\d+\\.x" },
      { key: "B", value: "line\nnext" },
      { key: "C", value: 'say "hi"' },
      { key: "D", value: "a\\b" },
    ]);
  });

  it("round-trips values written by serialiseDotenv", () => {
    const entries = [
      { key: "QUOTES", value: 'say "hi"' },
      { key: "SLASH", value: "a\\b\\d" },
      { key: "NL", value: "a\nb" },
      { key: "TAB", value: "a\tb" },
      { key: "PEM", value: "-----BEGIN KEY-----\nabc\ndef\n-----END KEY-----" },
    ];
    expect(parseEnvFile(serialiseDotenv(entries))).toEqual(
      [...entries].sort((a, b) => (a.key < b.key ? -1 : 1)),
    );
  });

  it("treats a spaced hash as an empty value and keeps hashes inside a value", () => {
    expect(parseEnvFile("B= # note\nA=abc#def\nC=#fff\n")).toEqual([
      { key: "B", value: "" },
      { key: "A", value: "abc#def" },
      { key: "C", value: "#fff" },
    ]);
  });

  it("strips backquoted values", () => {
    expect(parseEnvFile("A=`x y`\n")).toEqual([{ key: "A", value: "x y" }]);
  });
});

describe("isMultiKeyEnvPaste", () => {
  it("treats two assignments as a file paste", () => {
    expect(isMultiKeyEnvPaste("A=1\nB=2\n")).toBe(true);
  });

  it("leaves a single value alone, even when it contains equals", () => {
    expect(isMultiKeyEnvPaste("postgres://user:pw@host/db?x=1")).toBe(false);
    expect(isMultiKeyEnvPaste("ONLY=one")).toBe(false);
  });
});

describe("planEnvPasteRows", () => {
  it("marks new keys as added and existing keys as replaced", () => {
    expect(planEnvPasteRows(
      [{ key: "NEW_KEY", value: "fake-new" }, { key: "OLD_KEY", value: "fake-old" }],
      new Set(["OLD_KEY"]),
    )).toEqual([
      { key: "NEW_KEY", value: "fake-new", replaces: false },
      { key: "OLD_KEY", value: "fake-old", replaces: true },
    ]);
  });

  it("shows an invalid name next to the row and marks an empty value to skip", () => {
    expect(planEnvPasteRows(
      [{ key: "BAD-KEY", value: "fake" }, { key: "EMPTY", value: "" }],
      new Set(),
    )).toEqual([
      {
        key: "BAD-KEY",
        value: "fake",
        replaces: false,
        nameError: "Use letters, digits and underscores only",
      },
      {
        key: "EMPTY",
        value: "",
        replaces: false,
        skipEmpty: true,
      },
    ]);
  });
});

describe("emptySkipMessage", () => {
  it("says how many keys have no value", () => {
    expect(emptySkipMessage(0)).toBeNull();
    expect(emptySkipMessage(1)).toBe("1 key has no value and will be skipped");
    expect(emptySkipMessage(3)).toBe("3 keys have no value and will be skipped");
  });
});

describe("isMultilineEnvValue", () => {
  it("detects line breaks that a one-line input would drop", () => {
    expect(isMultilineEnvValue("one\ntwo")).toBe(true);
    expect(isMultilineEnvValue("plain")).toBe(false);
  });
});
