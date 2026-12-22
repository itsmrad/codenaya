import { expect, test } from "vitest";
import schema from "./schema";

// Convex refuses the whole push when an index name exceeds 64 characters; convex-test doesn't check.
test("index names fit Convex's identifier limit", () => {
  const names = Object.values(schema.tables).flatMap(table => table[" indexes"]().map(index => index.indexDescriptor));
  expect(names.length).toBeGreaterThan(0);
  expect(names.filter(name => name.length > 64)).toEqual([]);
});
