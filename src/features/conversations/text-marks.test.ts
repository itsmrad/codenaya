import { expect, it } from "vitest";

import { MAX_MARKED_LENGTH, textMarks } from "./text-marks";

const marked = (text: string) => textMarks(text)?.filter(({ kind }) => kind).map(({ kind, text: piece }) => [kind, piece]) ?? [];

it.each([
  ["Rename `App` to `Shop`", [["code", "`App`"], ["code", "`Shop`"]]],
  ["Make it **much bigger** now", [["bold", "**much bigger**"]]],
  ["**A**", [["bold", "**A**"]]],
  ["- one\n  * two\n3. three\n4) four", [["list", "-"], ["list", "  *"], ["list", "3."], ["list", "4)"]]],
  ["Fix:\n```ts\n- **a**\n```\n- b", [["code", "```ts\n- **a**\n```"], ["list", "-"]]],
  ["```ts\nconst a = 1;\n", [["code", "```ts\nconst a = 1;\n"]]],
  ["`**a**`", [["code", "`**a**`"]]],
])("marks %j", (text, marks) => {
  expect(marked(text)).toEqual(marks);
  expect(textMarks(text)!.map((piece) => piece.text).join("")).toBe(text);
});

it.each(["", "Make the button bigger", "a - b", "-5 degrees", "2 ** 3 ** 4", "one ` tick", "**", "**not\nbold**", "3.5 rem"])(
  "leaves %j alone",
  (text) => expect(textMarks(text)).toBeNull(),
);

it("leaves a very long message alone", () => {
  expect(textMarks("- " + "a".repeat(MAX_MARKED_LENGTH))).toBeNull();
});
