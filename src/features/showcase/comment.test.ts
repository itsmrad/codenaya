import { expect, test } from "vitest";

import { commentAsPrompt } from "./comment";

test("every line of a stranger's comment is quoted, whatever ends it", () => {
  const prompt = commentAsPrompt("one\ntwo\r\nthree\rfour\u2028five\n\nsix");
  expect(prompt.split("\n")).toEqual([
    "A visitor of my showcase page wrote:",
    "> one", "> two", "> three", "> four", "> five", "> ", "> six",
    "",
  ]);
});
