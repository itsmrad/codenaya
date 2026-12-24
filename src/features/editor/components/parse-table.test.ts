import { describe, expect, it } from "vitest";

import { parseTable, TABLE_ROW_CAP } from "./parse-table";

describe("parseTable", () => {
  it("reads commas, quotes and doubled quotes", () => {
    expect(parseTable('name,note\n"Ada","said ""hi"""\n', ",").rows).toEqual([
      ["name", "note"],
      ["Ada", 'said "hi"'],
    ]);
  });

  it("reads tabs for tsv", () => {
    expect(parseTable("a\tb\n1\t2\n", "\t").rows).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("caps big files and says they were cut", () => {
    const text = Array.from({ length: TABLE_ROW_CAP + 5 }, (_, i) => `r${i}`).join("\n");
    const parsed = parseTable(text, ",");
    expect(parsed.rows).toHaveLength(TABLE_ROW_CAP);
    expect(parsed.truncated).toBe(true);
    expect(parsed.rows[0]).toEqual(["r0"]);
  });
});
