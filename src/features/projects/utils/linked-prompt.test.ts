import { expect, it } from "vitest";

import { MAX_LINKED_PROMPT_LENGTH, parseLinkedPrompt } from "./linked-prompt";

const link = (prompt: string) => `?${new URLSearchParams({ prompt })}`;

it("reads the request of a link", () => {
  expect(parseLinkedPrompt("?prompt=Build%20a+booking%20page%0AWith%20times")).toEqual({
    prompt: "Build a booking page\nWith times",
  });
});

it.each(["", "?tab=templates", "?prompt=", "?prompt=%20%0A"])("finds none in %j", (search) => {
  expect(parseLinkedPrompt(search)).toBeNull();
});

it("takes out characters the reader can't see", () => {
  expect(parseLinkedPrompt(link("Build\u202E a\u200B page\u0000\u{E0041}"))).toEqual({ prompt: "Build a page" });
});

it("keeps markup as text", () => {
  expect(parseLinkedPrompt(link("<b>Hi</b>"))).toEqual({ prompt: "<b>Hi</b>" });
});

it("refuses a request over the limit instead of cutting it", () => {
  expect(parseLinkedPrompt(link("a".repeat(MAX_LINKED_PROMPT_LENGTH)))).toEqual({ prompt: "a".repeat(MAX_LINKED_PROMPT_LENGTH) });
  expect(parseLinkedPrompt(link("a".repeat(MAX_LINKED_PROMPT_LENGTH + 1)))).toEqual({ tooLong: true });
});
