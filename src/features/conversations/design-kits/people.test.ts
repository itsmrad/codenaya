import { describe, expect, it } from "vitest";

import { coloursInWords } from "./colour-words";
import { DESIGN_KITS, pickDesignKit, type DesignKitName } from "./index";

const picks = (words: string) => [...new Set(Array.from({ length: 40 }, (_, index) => pickDesignKit(words, `project${index}`)))].sort();
const SOFT_APPS: DesignKitName[] = ["calm-step", "small-drawings", "warm-dashboard"];

/** Invented people. Each may only get one of these kits, and the colour they named. */
const PEOPLE: [words: string, kits: DesignKitName[], colour?: string][] = [
  ["website where I note my dreams, in turquoise", ["small-drawings", "warm-dashboard", "colour-blocks"], "#3FC4C0"],
  ["light sky blue water reminder, very soft on the eyes", ["ribbon-rows"], "#8CCBEE"],
  ["lavender skincare tracker", ["small-drawings"], "#CFC3EE"],
  ["reminder for the medicines of my father, 74, he gets confused with phones", ["large-print"]],
  ["something calm that helps me with exam stress", ["calm-step"]],
  ["serious site for a law office, nothing flashy", ["sober-site"]],
  ["a dinosaur game for my six-year-old who loves green", ["big-buttons"], "#4FA35A"],
  ["wedding page, royal, maroon and gold", ["invitation"], "#7B1F2E"],
  ["cosy plant diary in mint green with stickers", ["sticker-book"], "#A9E2C6"],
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

  it("keeps the drawn creature for children and for learning by play", () => {
    expect(DESIGN_KITS["big-buttons"].look).toContain(": for children and for learning by play, ");
    for (const words of ["a dinosaur game for my six-year-old", "maths practice for my 7 year old", "letters to trace for my daughter in kindergarten", "my son is 6 and loves dinosaurs, can you make him a little game"]) expect(picks(words), words).toEqual(["big-buttons"]);
    for (const words of ["website for my plumbing business", "app for my plumbing jobs", "I run a plumbing firm with my son"]) expect(picks(words), words).not.toContain("big-buttons");
  });

  it("does not take a website for an app, or an app for a website", () => {
    for (const words of ["website for my planner shop", "website for a literary magazine", "website to sell my candles", "site for our choir"]) for (const name of picks(words)) expect(["drawn-site", "software-site", "bright-shop", "front-page", "cover-issue"], words).toContain(name);
    for (const words of ["website to write down my recipes", "a web page where I can note my dreams", "diary website"]) for (const name of picks(words)) expect(["quiet-page", "small-drawings", "warm-dashboard", "night-lime", "colour-blocks"], words).toContain(name);
  });

  it("says behind the colon of each new look who it is for, where the reading model sees it", () => {
    for (const name of ["sticker-book", "calm-step", "large-print", "sober-site"] as const) expect(DESIGN_KITS[name].look.split(": ")[1]).toMatch(/^for \w+/);
  });

  it("does not send people to a kit for a word with two meanings", () => {
    for (const [words, wrong] of [["recipes from my grandma", "large-print"], ["budget is 80 euros a week", "large-print"], ["my app is slow", "calm-step"], ["a gentle blue for my shop", "sticker-book"], ["senior year planner", "large-print"], ["royal blue bakery page", "invitation"],
      ["a pretty simple todo app", "sticker-book"], ["pretty much a calculator", "sticker-book"], ["a notes app with a clean aesthetic", "sticker-book"], ["booking for an aesthetic clinic", "sticker-book"],
      ["stress test dashboard", "calm-step"], ["stress-testing tool for our servers", "calm-step"], ["panic button for our building", "calm-step"]] as const) expect(picks(words), words).not.toContain(wrong);
    for (const words of ["something pretty for my recipes", "a todo app, pretty and soft", "make it pretty"]) expect(picks(words), words).toEqual(["sticker-book"]);
  });
});
