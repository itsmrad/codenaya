import { expect, test } from "vitest";

import { commentAsPrompt, commentAsReport } from "./comment";

test("every line of a stranger's comment is quoted, whatever ends it", () => {
  const prompt = commentAsPrompt("one\ntwo\r\nthree\rfour\u2028five\n\nsix");
  expect(prompt.split("\n")).toEqual([
    "A visitor of my showcase page wrote:",
    "> one", "> two", "> three", "> four", "> five", "> ", "> six",
    "",
  ]);
});

test("a report starts with the line to fill in and ends with the comment's id", () => {
  const lines = commentAsReport({ id: "c1", author: "Bob", title: "Bread", body: "Rude" }).split("\n");
  expect(lines[0]).toBe("What is wrong with it: ");
  expect(lines).toContain("Rude");
  expect(lines.at(-1)).toBe("Comment ID: c1");
});
