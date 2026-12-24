import { expect, test } from "vitest";

import { SITE_NAME, siteNameFrom } from "./site-name";

test.each([
  ["Lemon & Co. Café", "lemon-co-cafe"],
  ["  --My App!-- ", "my-app"],
  ["日本語", "my-app"],
  ["", "my-app"],
  [`${"a".repeat(62)} b`, "a".repeat(62)],
])("%j becomes a name the host takes", (name, expected) => {
  expect(siteNameFrom(name)).toBe(expected);
  expect(siteNameFrom(name)).toMatch(SITE_NAME);
});
