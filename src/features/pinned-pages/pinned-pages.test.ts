import { expect, test } from "vitest";

import { cleanPinPath } from "./pinned-pages";

test.each([
  ["/", "/"],
  [" /pricing ", "/pricing"],
  ["/shop/item?id=1#top", "/shop/item"],
  ["/a/../b", "/b"],
])("pins %j as %s", (input, path) => expect(cleanPinPath(input)).toBe(path));

test.each([
  "", "pricing", "https://example.com/", "//example.com/a", "/\\example.com", "/.//example.com", "javascript:alert(1)", `/${"a".repeat(200)}`,
])("refuses %j", (input) => expect(cleanPinPath(input)).toBeNull());
