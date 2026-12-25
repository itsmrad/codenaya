import { expect, it } from "vitest";

import { DESIGN_KITS } from "../../../src/features/conversations/design-kits";
import { PEOPLE } from "./people";
import { misses } from "./words";

/** What the words alone get wrong today. Lower it when it falls; it must not rise. */
const KNOWN_MISSES = 12;

it("keeps every person usable by the bench", () => {
  expect(new Set(PEOPLE.map(({ id }) => id)).size).toBe(PEOPLE.length);
  for (const { words } of PEOPLE) for (const kit of words?.notKits ?? []) expect(Object.keys(DESIGN_KITS)).toContain(kit);
});

it("understands the people no worse than before", () => {
  const wrong = PEOPLE.flatMap((person) => misses(person).map((miss) => `${person.id}: ${miss}`));
  expect(wrong.length, wrong.join("\n")).toBeLessThanOrEqual(KNOWN_MISSES);
});
