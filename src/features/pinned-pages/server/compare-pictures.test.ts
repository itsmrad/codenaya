import sharp from "sharp";
import { expect, test } from "vitest";

import { looksDifferent } from "./compare-pictures";

/** Lines of words as bars, since a test machine may have no font. */
const words = (top: number, lines: number, changed = -1) =>
  Array.from({ length: lines * 8 }, (_, index) => {
    const width = index === changed ? 58 : 84;
    return `<rect x="${80 + (index % 8) * 100}" y="${top + Math.floor(index / 8) * 32}" width="${width}" height="14" fill="#222"/>`;
  }).join("");

const page = ({ height = 800, button = "#2563eb", boxTop = 420, changedWord = -1, extra = "" } = {}) => sharp(Buffer.from(`
  <svg xmlns="http://www.w3.org/2000/svg" width="1280" height="${height}">
    <rect width="1280" height="${height}" fill="#fff"/>
    ${words(80, 6, changedWord)}
    <rect x="80" y="310" width="160" height="44" rx="8" fill="${button}"/>
    <rect x="80" y="${boxTop}" width="360" height="200" fill="#e5e7eb"/>
    ${height > 800 ? words(1000, 60) : ""}
    ${extra}
  </svg>`)).jpeg({ quality: 80 }).toBuffer();

const LONG = { height: 4000 };

test.each([
  ["the same page twice", {}, {}, false],
  ["the same long page twice", LONG, LONG, false],
  // Can't be told from a date or a counter, so it is said in the docs instead.
  ["one changed word", {}, { changedWord: 11 }, false],
  ["a button in another colour", {}, { button: "#9ca3af" }, true],
  ["a button in another colour on a long page", LONG, { ...LONG, button: "#9ca3af" }, true],
  ["a block that moved", {}, { boxTop: 500 }, true],
  ["a longer page", {}, { height: 1000 }, true],
  ["something new at the end of a long page", LONG, { ...LONG, extra: '<rect x="80" y="3700" width="400" height="120" fill="#dc2626"/>' }, true],
])("%s", async (_name, before, after, different) => {
  expect(await looksDifferent(await page(before), await page(after))).toBe(different);
});

test("the noise of saving a picture again is no change", async () => {
  const picture = await page();
  expect(await looksDifferent(picture, await sharp(picture).jpeg({ quality: 70 }).toBuffer())).toBe(false);
});

test("refuses what is no picture, or a larger one than ours", async () => {
  const picture = await page();
  await expect(looksDifferent(picture, new Uint8Array([0xff, 0xd8, 0xff]))).rejects.toThrow();
  await expect(looksDifferent(picture, await page({ height: 4100 }))).rejects.toThrow();
});
