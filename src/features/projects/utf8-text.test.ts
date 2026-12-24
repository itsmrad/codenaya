import { expect, test } from "vitest";

import { textFromUtf8Bytes } from "./utf8-text";

test("keeps valid UTF-8 and refuses bytes that are not UTF-8", () => {
  expect(textFromUtf8Bytes(new TextEncoder().encode("café"))).toBe("café");
  expect(textFromUtf8Bytes(Uint8Array.from([0x63, 0x61, 0x66, 0xe9]))).toBeNull();
  expect(textFromUtf8Bytes(Uint8Array.from([0x68, 0x00, 0x69]))).toBeNull();
});
