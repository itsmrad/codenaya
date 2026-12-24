import { expect, test } from "vitest";

import { textFromUtf8Bytes } from "./utf8-text";

test("keeps valid UTF-8 and refuses bytes that are not UTF-8", () => {
  expect(textFromUtf8Bytes(new TextEncoder().encode("café"))).toBe("café");
  expect(textFromUtf8Bytes(Uint8Array.from([0x63, 0x61, 0x66, 0xe9]))).toBeNull();
  expect(textFromUtf8Bytes(Uint8Array.from([0x68, 0x00, 0x69]))).toBeNull();
});

test("keeps a leading byte-order mark so a later push writes the same bytes", () => {
  const bytes = Uint8Array.from([0xef, 0xbb, 0xbf, 0x61]);
  const text = textFromUtf8Bytes(bytes);
  expect(text).not.toBeNull();
  expect(Buffer.from(text!, "utf-8")).toEqual(Buffer.from(bytes));
});
