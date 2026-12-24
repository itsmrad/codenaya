import { describe, expect, it } from "vitest";

import { splitSlashSkills } from "../skills/parse-slash";
import { asQuote, MAX_QUOTE_CHARS, splitQuotes, withoutQuotes } from "./quote";
import { userMessageBlocks } from "./user-message";

const code = "const a = 1;\n\n  return a;\n}";

describe("a quote", () => {
  it("comes back as it was, code and empty lines too", () => {
    expect(asQuote(code)).toBe("> const a = 1;\n>\n>   return a;\n> }");
    expect(splitQuotes(asQuote(code))).toEqual([{ quoted: true, text: code }]);
  });

  it("is cut when it is long", () => {
    expect(asQuote("x".repeat(MAX_QUOTE_CHARS + 1))).toBe(`> ${"x".repeat(MAX_QUOTE_CHARS)}…`);
  });

  it("shows as a quote between what the user wrote, not as code", () => {
    expect(userMessageBlocks(`About this:\n${asQuote(code)}\nWhy?`)).toEqual([
      { kind: "text", text: "About this:" },
      { kind: "quote", text: code },
      { kind: "text", text: "Why?" },
    ]);
  });

  it("keeps a skill named before it", () => {
    const { names, rest } = splitSlashSkills(`/review\n${asQuote("The page")}\nCheck it`);
    expect(names).toEqual(["review"]);
    expect(userMessageBlocks(rest).map(({ kind }) => kind)).toEqual(["quote", "text"]);
  });

  it("doesn't count as what the user wrote", () => {
    expect(withoutQuotes("Before\n> quoted\n>\n> more\nafter")).toBe("Before\nafter");
    expect(withoutQuotes("a > b\n>>> c")).toBe("a > b\n>>> c");
  });
});
