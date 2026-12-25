import { describe, expect, it } from "vitest";

import { STYLE_WORLDS, type StyleWorld } from "./design-kits/style";
import { PICKED_WORLD_LINE, READING_SYSTEM_PROMPT, parseReading, readingPrompt, readingSection } from "./reading";

const ANSWER = {
  language: "German",
  feel: "For a beekeeper who writes at the hive: calm and quick",
  wants: ["a page per hive", "write down the honey"],
  style: { start: STYLE_WORLDS[1].name, signature: "a row of hives", colours: { main: "#f2c14e", strength: "soft" } },
  touches: ["a small bee that sleeps in winter"],
  avoid: ["tiny text"],
};
const WORLDS = STYLE_WORLDS.slice(0, 3);
const read = (more: object = {}, worlds: readonly StyleWorld[] = WORLDS) => parseReading(JSON.stringify({ ...ANSWER, ...more }), worlds);

describe("parseReading", () => {
  it("reads the answer, also with words or a code fence around it", () => {
    const { suits: _suits, tone: _tone, ...start } = STYLE_WORLDS[1];
    const reading = { ...ANSWER, style: { ...start, signature: "a row of hives", colours: { main: "#F2C14E", strength: "soft" } }, coloursAsked: true };
    expect(read()).toEqual(reading);
    expect(parseReading(`Here it is:\n\`\`\`json\n${JSON.stringify(ANSWER)}\n\`\`\``, WORLDS)).toEqual(reading);
  });

  it.each(["", "NONE", "a lovely app", "{", "}{", "[]", "null", '{"wants": []}', '{"wants": "all"}', '{"wants": [3, " "]}'])("is no reading: %s", (answer) => {
    expect(parseReading(answer, WORLDS)).toBeNull();
  });

  it.each([
    [{ touches: "a bee" }, "touches", []],
    [{ language: 7 }, "language", ""],
  ] as const)("keeps only what is valid of %j", (more, key, expected) => {
    expect(read(more)![key]).toEqual(expected);
  });

  it("takes what the words change over the starting point, and the first one when none is named", () => {
    expect(read({ style: { start: STYLE_WORLDS[1].name, fonts: "special-elite", corners: "sharp" } })!.style).toMatchObject({
      name: STYLE_WORLDS[1].name, colours: STYLE_WORLDS[1].colours, fonts: "special-elite", corners: "sharp",
    });
    for (const style of [undefined, null, "sorry", { start: "no such look", kit: "toString" }]) {
      expect(read({ style })).toMatchObject({ style: { name: WORLDS[0].name, kit: WORLDS[0].kit }, coloursAsked: false });
    }
  });

  it("stays with the first starting point when the words are one bare request, so that no favourite of the model wins everywhere", () => {
    const other = STYLE_WORLDS[1];
    const bare = (style: object) => read({ wants: ["a website for my cafe"], style: { start: other.name, signature: "a paper bag", ...style } })!;
    const { suits: _suits, tone: _tone, ...first } = WORLDS[0];
    // Also when it repeats the parts of the one it took.
    for (const style of [{}, { corners: other.corners, lines: other.lines, depth: other.depth, texture: other.texture, space: other.space, fonts: other.fonts, colours: other.colours }]) {
      expect(bare(style)).toMatchObject({ style: first, coloursAsked: false });
    }
    // What is neither one's own is a wish and stays.
    expect(bare({ fonts: "special-elite", colours: { main: "#7A1F2B" } })).toMatchObject({
      style: { name: first.name, kit: first.kit, fonts: "special-elite", colours: { main: "#7A1F2B" } }, coloursAsked: true,
    });
  });

  it("keeps the page frame of the starting point, whatever the model says", () => {
    const worlds = WORLDS.map((world, index) => ({ ...world, kit: (["loud-poster", "drawn-site", "front-page"] as const)[index] }));
    expect(read({ style: { start: worlds[1].name, kit: "invitation" } }, worlds)!.style!.kit).toBe("drawn-site");
  });

  it("keeps the starting point's whole colours when the model repeats only the main one", () => {
    const { name, colours } = STYLE_WORLDS[1];
    expect(read({ style: { start: name, colours: { main: colours.main.toLowerCase(), strength: "strong" } } })!.style!.colours).toEqual(colours);
  });

  it.each([
    ["a colour of theirs", { main: "#7a1f2b" }, true],
    ["none", null, false],
    ["no colour", { main: "#F2C14E; } body { display: none" }, false],
    ["the starting point's own, repeated", STYLE_WORLDS[1].colours, false],
  ])("tells whether the colours are theirs: %s", (_, colours, asked) => {
    expect(read({ style: { start: STYLE_WORLDS[1].name, colours } })!.coloursAsked).toBe(asked);
  });

  it("counts a colour that every starting point took from their words", () => {
    const mint = WORLDS.map((world) => ({ ...world, colours: { main: "#A9E2C6", strength: "normal" as const } }));
    expect(read({ style: { start: STYLE_WORLDS[1].name, colours: { main: "#a9e2c6" } } }, mint)!.coloursAsked).toBe(true);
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

it("offers the looks to start from, without their page frames", () => {
  const prompt = readingPrompt(WORLDS);
  for (const { kit } of WORLDS) expect(prompt).not.toContain(kit);
  for (const { name, signature } of WORLDS) expect(prompt).toMatch(new RegExp(`\\n- ${name}: .*${signature.slice(0, 20)}`));
});

it("keeps the rules a real try-out showed to be missing", () => {
  for (const rule of ["Hindi in Latin letters with English", "Guess nobody's age, gender, role or skill", "Add no fact they did not give", "take the first that does not go against their words", "[] when somebody grieves or is ill", "Name sign-in, accounts, storing or sharing only when they turned them down"]) {
    expect(READING_SYSTEM_PROMPT).toContain(rule);
  }
  // It goes out before every first build: room for a rule, not for a rule per person.
  expect(READING_SYSTEM_PROMPT.length).toBeLessThan(4_700);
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
    const bare = read({ style: null, touches: [], avoid: [] });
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

it("drops only the line that names a picked look", () => {
  expect("A page for my bees\n\nDecisions from setup:\n- Style: Red barn\n- How it should feel: calm".replace(PICKED_WORLD_LINE, "")).toBe(
    "A page for my bees\n\nDecisions from setup:\n\n- How it should feel: calm");
});
