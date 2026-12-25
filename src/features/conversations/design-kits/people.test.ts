import { describe, expect, it } from "vitest";

import { coloursInWords } from "./colour-words";
import { pickDesignKit, type DesignKitName } from "./index";

const picks = (words: string) => [...new Set(Array.from({ length: 40 }, (_, index) => pickDesignKit(words, `project${index}`)))].sort();
const SOFT_APPS: DesignKitName[] = ["calm-step", "small-drawings", "warm-dashboard"];

/** Invented people. Each may only get one of these kits, and the colour they named. */
const PEOPLE: [words: string, kits: DesignKitName[], colour?: string][] = [
  ["pink journal website where I write my day", ["small-drawings"], "#F484AD"],
  ["light sky blue water reminder, very soft on the eyes", ["ribbon-rows"], "#8CCBEE"],
  ["lavender skincare tracker", ["small-drawings"], "#CFC3EE"],
  ["reminder for the medicines of my father, 74, he gets confused with phones", ["large-print"]],
  ["something calm that helps me with exam stress", ["calm-step"]],
  ["serious site for a law office, nothing flashy", ["sober-site"]],
  ["a dinosaur game for my six-year-old who loves green", ["big-buttons"], "#4FA35A"],
  ["wedding page, royal, maroon and gold", ["invitation"], "#7B1F2E"],
  ["cute habit tracker in baby pink and whitish with stickers", ["sticker-book"], "#F4C2CB"],
  ["I study law and want a cute planner for my cases", ["sticker-book"]],
  ["cosy little shop for my crochet animals", ["sticker-book"]],
  ["website for my dental clinic, sober and clear, no bright colours", ["sober-site"]],
  ["workout log, dark and strong, red", ["night-lime"], "#D2342E"],
  ["app for our gaming clan with match results", ["night-lime"]],
  ["list of the anime I have watched", ["loud-poster"]],
  ["big letters please, a phone book for my grandma who is 81", ["large-print"]],
  ["mujhe halka gulabi diary chahiye", ["small-drawings"], "#F9BBD2"],
  ["my shifts as a nurse, I am always tired, not too bright", SOFT_APPS],
  ["maths practice for my 7 year old, yellow", ["big-buttons"], "#FFD43B"],
  ["I can't sleep, something gentle for the night in navy", ["calm-step"], "#1F3A63"],
  ["website for my bakery in mint green", ["bright-shop", "drawn-site"], "#A9E2C6"],
  ["somewhere to write my notes", ["quiet-page", "colour-blocks"]],
  ["app to run my law office", ["warm-dashboard", "colour-blocks", "night-lime", "small-drawings"]],
  ["track the hours at our construction site", ["warm-dashboard", "colour-blocks", "night-lime", "small-drawings"]],
];

describe("what people of very different kinds get", () => {
  it.each(PEOPLE)("%s", (words, kits, colour) => {
    for (const name of picks(words)) expect(kits).toContain(name);
    expect(coloursInWords(words)?.main).toBe(colour);
  });

  it("does not take a website for an app, or an app for a website", () => {
    for (const words of ["website for my planner shop", "website for a literary magazine", "website to sell my candles", "site for our choir"]) for (const name of picks(words)) expect(["drawn-site", "software-site", "bright-shop", "front-page"], words).toContain(name);
    for (const words of ["website to write my day", "a web page where I can note my dreams", "diary website"]) for (const name of picks(words)) expect(["quiet-page", "small-drawings", "warm-dashboard", "night-lime", "colour-blocks"], words).toContain(name);
  });

  it("does not send people to a kit for a word with two meanings", () => {
    for (const [words, wrong] of [["recipes from my grandma", "large-print"], ["budget is 80 euros a week", "large-print"], ["my app is slow", "calm-step"], ["a gentle blue for my shop", "sticker-book"], ["senior year planner", "large-print"], ["royal blue bakery page", "invitation"]] as const) expect(picks(words), words).not.toContain(wrong);
  });
});
