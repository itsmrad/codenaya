import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { HEIGHT, INKS, WIDTH, coverImage, drawCover, landscapeDots, printLandscape } from "./cover-art";

// Convex ids made one after another share most of their letters.
const IDS = Array.from({ length: 60 }, (_, i) => `j57a8q2k6m4w1x9c3v5b7n0d2f7${i.toString(36).padStart(2, "0")}`);

it("draws the same picture for the same id", () => {
  for (const id of IDS.slice(0, 12)) expect(drawCover(id)).toEqual(drawCover(id));
});

it("gives neighbours clearly different pictures", () => {
  const pictures = IDS.map((id) => drawCover(id));
  for (let i = 1; i < pictures.length; i++) {
    const changed = pictures[i].filter((ink, at) => ink !== pictures[i - 1][at]).length;
    expect(changed / pictures[i].length, `${IDS[i - 1]} and ${IDS[i]}`).toBeGreaterThan(0.3);
  }
});

it("never draws the fields by night", () => {
  for (const id of IDS) expect(drawCover(id, "fields")).not.toEqual(drawCover(id, "fields", "night"));
});

it("prints only the scene tokens of globals.css", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  const tokens = [...css.matchAll(/--color-scene-[a-z-]+: (#[0-9a-f]{6});/g)].map(([, hex]) => hex);
  expect(Object.values(INKS).toSorted()).toEqual(tokens.toSorted());
});

it("packs the picture into a bitmap the browser reads", () => {
  const file = Buffer.from(coverImage(IDS[0]).split(",")[1], "base64");
  const dots = drawCover(IDS[0]);
  expect(file.toString("latin1", 0, 2)).toBe("BM");
  expect([file.readUInt32LE(2), file.readUInt32LE(18), file.readUInt32LE(22)]).toEqual([file.length, WIDTH, HEIGHT]);
  // The last row of the picture comes first in the file.
  expect(file[file.readUInt32LE(10)]).toBe((dots[WIDTH * (HEIGHT - 1)] << 4) | dots[WIDTH * (HEIGHT - 1) + 1]);
});

it("thins a landscape out only at the edge where the work begins", () => {
  const { cols, rows, pixels } = printLandscape(landscapeDots(IDS[0], false), 1040, 600, "bottom");
  const inked = (y: number) => Array.from({ length: cols }, (_, x) => pixels[(y * cols + x) * 4 + 3]).filter(Boolean).length;
  expect(inked(0)).toBe(cols);
  expect(inked(rows >> 1)).toBe(cols);
  expect(inked(rows - 1)).toBeLessThan(cols / 4);
});

it("hangs the cloud's puffs unevenly, never on one straight foot", () => {
  const inks = Object.keys(INKS);
  const cloud = [inks.indexOf("high"), inks.indexOf("sky")]; // by night, above the hill, no other shape has these
  for (const id of IDS.slice(0, 12)) {
    const dots = drawCover(id, "cloud", "night");
    const onRow = new Array<number>(73).fill(0);
    for (let x = 0; x < WIDTH; x++) {
      const foot = onRow.findLastIndex((_, y) => cloud.includes(dots[y * WIDTH + x]));
      if (foot >= 0) onRow[foot]++;
    }
    expect(Math.max(...onRow), id).toBeLessThan(WIDTH / 2);
  }
});
