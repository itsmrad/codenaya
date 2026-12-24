import { expect, it } from "vitest";

import { messageSnippet } from "./message-snippet";

it("gives a short message whole, on one line", () => {
  expect(messageSnippet("Make the\n\nheader  blue", "header")).toBe("Make the header blue");
});

it("cuts a long message around the found word, whatever its case", () => {
  const snippet = messageSnippet(`${"before ".repeat(60)}Header colour ${"after ".repeat(60)}`, "header");
  expect(snippet).toMatch(/^…before .*Header colour after .*…$/);
  expect(snippet.length).toBeLessThanOrEqual(142);
});

it("keeps the found word when there is no space before it", () => {
  expect(messageSnippet(`${"x".repeat(500)}header`, "header")).toContain("header");
  expect(messageSnippet(`a ${"x".repeat(500)}header`, "header")).toContain("header");
});

it("starts at the beginning when no word is in it literally", () => {
  expect(messageSnippet("y ".repeat(200), "header")).toMatch(/^y y .*…$/);
});
