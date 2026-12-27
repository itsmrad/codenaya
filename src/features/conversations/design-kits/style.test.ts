import { describe, expect, it } from "vitest";

import { contrastRatio } from "@/features/projects/theme";

import { bannedStyles, isPurple } from "../inngest/tools/banned-styles";
import { coloursInWords } from "./colour-words";
import { codeInStyle } from "./dress";
import { DESIGN_KITS, designKitNote, designKitSection, kitTokens, openingPalette, type DesignKitName } from "./index";
import type { DesignKit } from "./kit";
import { paletteFrom } from "./palette";
import { FONT_PAIRS } from "./fonts";
import { MAX_SIGNATURE, parseStyle, STYLE_WORLDS, worldNamed, worldRead, worldsFor, type Style, type StyleWorld } from "./style";
import { isSite } from "./words";
import { ROWS } from "./worlds";

const IDS = Array.from({ length: 10 }, (_, index) => `project-${index}`);
const BARE = ["make me a website for my cafe", "a habit tracker", "a portfolio website", "an app for my shop", "make me a website", "something for our choir", "website for my law firm"];
const siteOf = (name: DesignKitName) => (DESIGN_KITS[name] as DesignKit).site;
const look = ({ kit, fonts, colours }: StyleWorld) => `${kit} ${fonts} ${colours.main}`;

describe("the style worlds", () => {
  it("are many, each with a short name of its own and parts that exist", () => {
    expect(STYLE_WORLDS.length).toBeGreaterThanOrEqual(120);
    expect(new Set(STYLE_WORLDS.map(({ name }) => name)).size).toBe(STYLE_WORLDS.length);
    for (const world of STYLE_WORLDS) {
      expect(world.name.length, world.name).toBeLessThanOrEqual(28);
      expect(world.signature.length, world.name).toBeLessThanOrEqual(MAX_SIGNATURE);
      expect(world, world.name).toMatchObject(parseStyle({ ...world }, [])!);
    }
    for (const key of Object.keys(FONT_PAIRS)) expect(key.length).toBeLessThan(25);
    expect(new Set(STYLE_WORLDS.flatMap(({ name }) => IDS.map((id) => worldNamed(name, "", id)!.fonts))).size).toBeGreaterThan(55);
  });

  it("are readable by day and at night", () => {
    const weak: string[] = [];
    for (const { name } of STYLE_WORLDS) for (const id of IDS.slice(0, 4)) {
      const { colours } = worldNamed(name, "", id)!;
      const theme = paletteFrom(colours.main, colours.strength, colours.second);
      for (const mode of ["light", "dark"] as const) {
        const tokens = kitTokens(theme, mode);
        const pairs = [["foreground", "background"], ["foreground", "card"], ["muted-foreground", "background"], ["muted-foreground", "card"], ["primary-foreground", "primary"], ["sidebar-foreground", "sidebar"], ["field-foreground", "field-1"], ["field-foreground", "field-2"]];
        for (const [front, on] of pairs) if (contrastRatio(tokens[front], tokens[on]) < 4.5) weak.push(`${name} ${mode} ${front} on ${on}`);
      }
    }
    expect(weak).toEqual([]);
  }, 20_000);
});

describe("worldsFor", () => {
  it.each(BARE)("gives ten projects with the same few words ten looks: %s", (words) => {
    const first = IDS.map((id) => worldsFor(words, id)[0]);
    expect(new Set(first.map(look)).size).toBe(10);
    expect(new Set(first.map(({ name, kit }) => `${name} ${kit}`)).size).toBeGreaterThanOrEqual(6);
    for (const { colours } of first) expect(isPurple(colours.main), colours.main).toBe(false);
    for (const id of IDS) {
      const worlds = worldsFor(words, id);
      expect(worlds).toEqual(worldsFor(words, id));
      expect(new Set(worlds.map(({ name }) => name)).size).toBe(6);
      for (const { kit } of worlds) expect(isSite(words) ? siteOf(kit) : siteOf(kit) !== "only", `${words}: ${kit}`).toBeTruthy();
    }
  });

  it("does not repeat the last projects, and gives fewer when all is used up", () => {
    const recent: string[] = [];
    for (const id of IDS.slice(0, 5)) {
      const [world] = worldsFor("a website for my cafe", id, recent);
      for (const used of [world.name, world.fonts]) expect(recent).not.toContain(used);
      recent.push(world.name, world.kit, world.fonts);
    }
    expect(worldsFor("a cafe", "a", STYLE_WORLDS.map(({ name }) => name))).toEqual([]);
  });

  it("gives a skeleton built around photos only to those who speak of photos", () => {
    const photoKits = ["photo-names", "photo-market", "photo-feed", "quiet-luxury"];
    const kitsOf = (words: string) => new Set(IDS.flatMap((id) => [...worldsFor(words, id), worldNamed("Tea house at dusk", words, id)!].map(({ kit }) => kit)));
    for (const words of [...BARE, "a website for our small hotel", "a wedding website", "my recipes in one place"]) {
      expect([...kitsOf(words)].filter((kit) => photoKits.includes(kit)), words).toEqual([]);
    }
    for (const words of ["a website for my cafe with my own photos", "a portfolio for my pictures"]) expect([...kitsOf(words)].some((kit) => photoKits.includes(kit)), words).toBe(true);
    expect([...kitsOf("a social feed for our club")].filter((kit) => photoKits.includes(kit))).toEqual([]);
    expect(kitsOf("a feed for our club's photos")).toContain("photo-feed");
  });

  it.each(["make me a website for my cafe", "a website for my candle shop", "a website for our choir"])("gives a hundred people with the same few words many skeletons, none to more than a quarter: %s", (words) => {
    const kits = Array.from({ length: 100 }, (_, index) => worldsFor(words, `person-${index}`)[0].kit);
    const counts = [...new Set(kits)].map((kit) => kits.filter((one) => one === kit).length);
    expect(counts.length).toBeGreaterThanOrEqual(8);
    expect(Math.max(...counts)).toBeLessThanOrEqual(25);
  });

  it("has six skeletons or more for a site without photos, in every tone", () => {
    const tones = new Map<string, Set<string>>();
    for (const { name, tone } of STYLE_WORLDS) for (let index = 0; index < 30; index++) tones.set(tone, (tones.get(tone) ?? new Set()).add(worldNamed(name, "make me a website", `person-${index}`)!.kit));
    for (const [tone, kits] of tones) expect(kits.size, tone).toBeGreaterThanOrEqual(6);
  });

  it("gives the next project of the same person a skeleton they have not had", () => {
    for (const id of IDS) {
      const had: string[] = [];
      for (let project = 0; project < 5; project++) {
        const [{ kit, name, fonts }] = worldsFor("make me a website for my cafe", `${id}-${project}`, had);
        expect(had).not.toContain(kit);
        had.push(kit, name, fonts);
      }
    }
  });

  it.each(["make me a website for my cafe", "a habit tracker", "something for our choir"])("leaves no more than two thirds of the pages nearly white: %s", (words) => {
    const pages = Array.from({ length: 100 }, (_, index) => worldsFor(words, `person-${index}`)[0].colours).map(({ main, strength, second }) => paletteFrom(main, strength, second).light[0]);
    const white = pages.filter((hex) => hex.slice(1).match(/../g)!.every((part) => parseInt(part, 16) >= 0xf0)).length;
    expect(white).toBeLessThan(67);
    expect(white).toBeGreaterThan(10);
  });

  it("puts what somebody says before chance", () => {
    for (const id of IDS) {
      for (const { colours } of worldsFor("a florist website in mint green", id)) expect(colours.main).toBe("#A9E2C6");
      for (const { colours } of worldsFor("a sleep diary, very soft on the eyes", id)) expect(colours.strength).toBe("soft");
      expect(worldsFor("a cute planner for a law student", id)[0].suits).toContain("cute");
      expect(worldsFor("a retro website for my band", id)[0].suits).toContain("retro");
      expect(["large-print", "sober-site"]).toContain(worldsFor("reminders for my father who gets confused with phones, big buttons", id)[0].kit);
      for (const { tone } of worldsFor("website for my dental clinic", id)) expect(["quiet", "warm"]).toContain(tone);
      expect(worldsFor("a team chat", id)[0].kit).toBe("friendly-chat");
    }
  });
});

describe("worldNamed", () => {
  it("gives a card's colours and shapes again for the same words and seed", () => {
    for (const words of BARE) for (const card of worldsFor(words, "a", ["invitation", "fraunces"])) {
      expect(worldNamed(card.name, words, "a"), card.name).toMatchObject({ ...card, kit: expect.any(String), fonts: expect.any(String) });
    }
  });
});

/** The words by which a look is known. */
const saysOf = (name: string) => ROWS.find(([own]) => own === name)![7] ?? "";
it.each([
  ["a site for our street, like an old newspaper", /newspaper/],
  ["a habit tracker, pixel art", /pixel art/],
  ["art deco website for my bar", /art deco/],
  ["a minimalist notes app", /minimal/],
  ["a brutlaist portfolio", /brutalis/],
  ["vaporwave page for my mixtape", /vaporwave/],
])("follows a look the words name, another one for everybody: %s", (words, says) => {
  const first = IDS.map((id) => worldsFor(words, id)[0].name);
  for (const name of first) expect(saysOf(name), name).toMatch(says);
  expect(new Set(first).size).toBeGreaterThan(1);
});

it("finds the look behind a description, and what is built in another language", () => {
  const read = (words: string, about: string, look: string, id: string) => worldRead(words, { about, look, chosen: worldsFor(words, id)[0] }, id);
  for (const id of IDS) {
    expect(saysOf(read("notes, like those old green monitors", "notes app", "old green computer screen", id)!.name)).toMatch(/terminal|phosphor|monitor/);
    expect(siteOf(read("eine Webseite für unser Weingut", "winery website", "", id)!.kit)).toBeTruthy();
    expect(read("a website for my cafe", "cafe website", "", id)).toBeNull();
  }
});

it("keeps looks for those who ask apart from everybody else", () => {
  const only = new Set(ROWS.filter((row) => row[9] === "asked").map(([name]) => name));
  expect(only.size).toBeGreaterThan(10);
  for (const words of BARE) for (const id of IDS) for (const { name } of worldsFor(words, id)) expect(only.has(name), name).toBe(false);
});

it("does not take a look that is turned down, or one only for sites in an app", () => {
  for (const id of IDS) {
    expect(worldsFor("a website for my bakery, not loud", id).map(({ kit }) => kit).every((kit) => kit === "loud-poster")).toBe(false);
    expect(worldsFor("an elegant team chat", id)[0].kit).toBe("friendly-chat");
  }
});

describe("parseStyle", () => {
  const worlds = worldsFor("a website for my cafe", "a");

  it("keeps the good parts and takes the rest from the first world", () => {
    const style = parseStyle({ name: "Rainy tram stop", kit: "loud-poster", colours: { main: "#1b8a8f", strength: "wild" }, fonts: "comic-sans", corners: "sharp", lines: 3, signature: `drops\n<b>run</b> \`down\` ${"x".repeat(400)}` }, worlds)!;
    expect(style).toMatchObject({ name: "Rainy tram stop", kit: "loud-poster", colours: { main: "#1B8A8F", strength: "normal" }, fonts: worlds[0].fonts, corners: "sharp", lines: worlds[0].lines });
    expect(style.signature).toMatch(/^drops b run \/b down x+$/);
    expect(style.signature.length).toBe(MAX_SIGNATURE);
  });

  it("is the first world for an answer that is none, and null without any world", () => {
    for (const nothing of [{}, null, "sorry", { kit: "constructor", fonts: "toString" }]) expect(parseStyle(nothing, worlds)).toMatchObject({ name: worlds[0].name, kit: worlds[0].kit, fonts: worlds[0].fonts });
    expect(parseStyle({}, [])).toBeNull();
  });

  it("leaves the kit of the last project where another one suits", () => {
    expect(parseStyle({ kit: worlds[0].kit }, worlds, [worlds[0].kit])!.kit).not.toBe(worlds[0].kit);
  });
});

describe("a kit in somebody's style", () => {
  const style: Style = { ...worldNamed("1960s seaside postcard", "", "a")!, kit: "small-drawings", colours: { main: "#E4572E", second: "#2E86AB", strength: "normal" }, fonts: "fraunces", corners: "sharp", lines: "thick", depth: "hard", texture: "dots" };
  const names = Object.keys(DESIGN_KITS) as DesignKitName[];

  it("holds the style's colours, faces, shape and idea, in the section, the note and the first picture", () => {
    const [section, note] = [designKitSection(style, "a", "a list for my plants", null), designKitNote(style, "a", "a list for my plants", null)];
    const [ground, , , , accent] = openingPalette(style, "a", "a list for my plants", null);
    for (const text of [section, note]) for (const part of [ground, accent, "Fraunces", style.name]) expect(text).toContain(part);
    for (const part of ["--radius: 0rem", "Figtree", style.signature, "square corners", "background-image: url("]) expect(section).toContain(part);
    expect(section).not.toMatch(/Gabarito|Vary:|rounded-3xl|rounded-\[34px\]/);
    // Nobody asked for these colours, so nothing says so.
    expect(section + note).not.toMatch(/colours of the user's first message|colours I asked for/);
  });

  it("gives way to the colours somebody asks for, and says whose they are", () => {
    for (const strength of ["normal", undefined] as const) {
      const colours = strength && { main: "#A9E2C6", strength };
      expect(openingPalette(style, "a", "a plant list in mint green", colours)).toEqual(paletteFrom("#A9E2C6", strength ?? coloursInWords("a plant list in mint green")!.strength).light);
      expect(designKitNote(style, "a", "a plant list in mint green", colours)).toContain("the colours I asked for");
    }
    const purple = { ...style, colours: { main: "#7E46B0", strength: "normal" as const } };
    expect(designKitSection(purple, "a", "a plant list", null)).not.toContain("#7E46B0");
    expect(openingPalette(purple, "a", "a purple plant list")).toEqual(openingPalette("small-drawings", "a", "a purple plant list"));
  });

  it("leaves a kit picked by hand as it is", () => {
    for (const name of names) {
      const section = designKitSection(name, "a");
      expect(section).toContain(DESIGN_KITS[name].code);
      expect(section).not.toContain("Signature, drawn");
    }
  });

  it("keeps circles round and code whole, whatever the shape", () => {
    expect(codeInStyle('<i className="size-4 rounded-full" /><p className="rounded-full px-3 shadow-lg border-b border-border">border</p>', style)).toBe('<i className="size-4 rounded-full" /><p className="rounded-none px-3 shadow-lg border-b-3 border-foreground">border</p>');
    expect(codeInStyle('<p className="flex border-b border-border shadow-lg md:border-l">', { ...style, lines: "none", depth: "flat" })).toBe('<p className="flex">');
    expect(codeInStyle('<a className="text-[clamp(40px,6vw,90px)] leading-none font-medium">', { ...style, fonts: "gloock" })).toContain("leading-none font-normal");
    expect(codeInStyle('<rect y="4" rx="26" className="fill-field-2" />', { ...style, corners: "sharp" })).toBe('<rect y="4" className="fill-field-2" />');
    expect(codeInStyle('<rect y="4" rx="26" className="fill-field-2" />', { ...style, corners: "round" })).toContain('rx="26"');
    expect(codeInStyle('<h1 className="text-6xl font-extrabold">', { ...style, fonts: "gloock" })).toContain("text-6xl font-normal");
    expect(codeInStyle('<span className="font-display text-2xl font-semibold">', { ...style, fonts: "league-gothic" })).toContain("text-2xl font-normal");
    for (const [fonts, stops] of [["league-gothic", true], ["fredoka", false]] as const) expect(designKitSection({ ...style, fonts }, "a").includes("font-synthesis: none")).toBe(stops);
    for (const name of names) for (const world of STYLE_WORLDS.filter((_, index) => index % 60 === 0)) {
      const [own, code] = [DESIGN_KITS[name].code, codeInStyle(DESIGN_KITS[name].code, world)].map((text) => text.replace(/ rx="\d\d"/g, "").replace(/"[^"\n]*"/g, "").replace(/font-\w+/g, ""));
      expect(code).toBe(own);
      expect(designKitSection({ ...world, kit: name }, "a", "", null)).not.toMatch(/(?<!-)\bserif\b|text-field-\d/);
      const theme = designKitSection({ ...world, kit: name }, "a", "", null).split("Theme file, over")[1].split("Light and dark")[0];
      expect(bannedStyles([{ path: "a.css", content: theme }], "")).toEqual([]);
    }
  });

  it("is on average hardly longer than the kits were", () => {
    const size = (look: Style | DesignKitName) => designKitSection(look, "a", "", null).length + designKitNote(look, "a", "", null).length;
    const mean = (list: number[]) => Math.round(list.reduce((sum, one) => sum + one, 0) / list.length);
    const before = mean(names.map(size));
    const after = mean(names.flatMap((kit, index) => STYLE_WORLDS.filter((_, at) => at % 97 === index % 97).map((world) => size({ ...world, kit }))));
    // The rules about looks beside it are 8,000 characters shorter with a style (see design-style.test.ts).
    expect(after, `${before} before`).toBeLessThanOrEqual(before * 1.02);
  });
});
