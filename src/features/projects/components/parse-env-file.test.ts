import { describe, expect, it } from "vitest";

import { isMultiKeyEnvPaste, parseEnvFile, planEnvPasteRows } from "./parse-env-file";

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

  it("shows an invalid name and an empty value next to the row", () => {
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
        valueError: "Value is required",
      },
    ]);
  });
});
