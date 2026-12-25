import { describe, expect, it } from "vitest";

import { DESIGN_KITS } from "./design-kits";
import { READING_SYSTEM_PROMPT, parseReading, readingSection } from "./reading";

const ANSWER = {
  language: "German",
  feel: "For a beekeeper who writes at the hive: calm and quick",
  wants: ["a page per hive", "write down the honey"],
  kit: "big-buttons",
  colours: { main: "#f2c14e", strength: "soft" },
  touches: ["a small bee that sleeps in winter"],
  avoid: ["tiny text"],
};
const read = (more: object = {}) => parseReading(JSON.stringify({ ...ANSWER, ...more }));

describe("parseReading", () => {
  it("reads the answer, also with words or a code fence around it", () => {
    const reading = { ...ANSWER, colours: { main: "#F2C14E", strength: "soft" } };
    expect(read()).toEqual(reading);
    expect(parseReading(`Here it is:\n\`\`\`json\n${JSON.stringify(ANSWER)}\n\`\`\``)).toEqual(reading);
  });

  it.each(["", "NONE", "a lovely app", "{", "}{", "[]", "null", '{"wants": []}', '{"wants": "all"}', '{"wants": [3, " "]}'])("is no reading: %s", (answer) => {
    expect(parseReading(answer)).toBeNull();
  });

  it.each([
    [{ kit: "no-such-kit" }, "kit", null],
    [{ kit: "toString" }, "kit", null],
    [{ colours: { main: "pink", strength: "soft" } }, "colours", null],
    [{ colours: { main: "#F2C14E; } body { display: none" } }, "colours", null],
    [{ colours: "#F2C14E" }, "colours", null],
    [{ colours: null }, "colours", null],
    [{ colours: { main: "#F2C14E", strength: "neon" } }, "colours", { main: "#F2C14E", strength: "normal" }],
    [{ colours: { main: "#7a1f2b", second: "#c9a227", strength: "strong" } }, "colours", { main: "#7A1F2B", second: "#C9A227", strength: "strong" }],
    [{ colours: { main: "#7a1f2b", second: "gold", strength: "strong" } }, "colours", { main: "#7A1F2B", strength: "strong" }],
    [{ touches: "a bee" }, "touches", []],
    [{ language: 7 }, "language", ""],
  ] as const)("keeps only what is valid of %j", (more, key, expected) => {
    expect(read(more)![key]).toEqual(expected);
  });

  it("caps counts and lengths, on one line each and none twice", () => {
    const many = Array.from({ length: 40 }, (_, index) => `wish ${index}`);
    const reading = read({ wants: ["same", "same", "two\n\nlines", "x".repeat(900), ...many], touches: many, avoid: many, feel: "y".repeat(900) })!;
    expect(reading.wants.slice(0, 2)).toEqual(["same", "two lines"]);
    expect(reading.wants).toHaveLength(12);
    expect(reading.wants[2]).toHaveLength(200);
    expect([reading.touches.length, reading.avoid.length, reading.feel.length]).toEqual([3, 6, 300]);
  });
});

it("offers every kit by name", () => {
  for (const name of Object.keys(DESIGN_KITS)) expect(READING_SYSTEM_PROMPT).toContain(`\n- ${name}: `);
});

it("keeps the rules a real try-out showed to be missing", () => {
  for (const rule of ["Hindi in Latin letters with English", "Guess nobody's age, gender, role or skill", "Add no fact they did not give", "[] when somebody grieves or is ill", "Name sign-in, accounts, storing or sharing only when they turned them down"]) {
    expect(READING_SYSTEM_PROMPT).toContain(rule);
  }
  // It goes out before every first build: room for a rule, not for a rule per person.
  expect(READING_SYSTEM_PROMPT.split("\nDesigns:")[0].length).toBeLessThan(4_600);
});

describe("readingSection", () => {
  it("gives all wishes in order, the feeling and the colour, and the touches last", () => {
    const section = readingSection(read(), false);
    const places = ["calm and quick", "#F2C14E, soft", "1. a page per hive", "2. write down the honey", "- tiny text", "- a small bee"].map((words) => section.indexOf(words));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it("says nothing without a reading, and nothing of what was not named", () => {
    expect(readingSection(null, false)).toBe("");
    const bare = read({ colours: null, touches: [], avoid: [] });
    expect(readingSection(bare, false)).not.toMatch(/colour:|Not for them|Small touches/);
  });

  it("leaves the colour to the tokens of a kit", () => {
    expect(readingSection(read(), true)).not.toMatch(/#F2C14E|colour:/);
  });

  it("has the theme file's comment describe the app and never the person", () => {
    const section = readingSection(read(), true);
    expect(section).toContain("comment at the top of the theme file how the app should feel and what to leave out");
    expect(section).toContain("describe the app");
    expect(section).toContain("never the person, so no age, illness, exam, family or name");
  });
});
