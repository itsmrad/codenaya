import { expect, it } from "vitest";

import { keyboardInset } from "./use-keyboard-inset";

it("is the part of the page the keyboard covers", () => {
  expect(keyboardInset(800, null)).toBe(0);
  expect(keyboardInset(800, { height: 800, offsetTop: 0, scale: 1 })).toBe(0);
  expect(keyboardInset(800, { height: 480, offsetTop: 0, scale: 1 })).toBe(320);
  // iOS has already scrolled part of the page up.
  expect(keyboardInset(800, { height: 480, offsetTop: 200, scale: 1 })).toBe(120);
  // A pinch zoom is not a keyboard.
  expect(keyboardInset(800, { height: 400, offsetTop: 0, scale: 2 })).toBe(0);
});
