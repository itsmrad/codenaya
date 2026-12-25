import { describe, expect, it } from "vitest";

import { contrastRatio } from "@/features/projects/theme";

import { DESIGN_KITS, kitTokens } from "./index";
import { paletteFrom } from "./palette";
import { FONT_PAIRS, isSite, MAX_SIGNATURE, parseStyle, STYLE_WORLDS, worldNamed, worldsFor, type StyleWorld } from "./style";

const IDS = Array.from({ length: 10 }, (_, index) => `project-${index}`);
const BARE = ["make me a website for my cafe", "a habit tracker", "a portfolio website", "an app for my shop", "make me a website", "something for our choir", "website for my law firm"];
const look = ({ kit, fonts, colours }: StyleWorld) => `${kit} ${fonts} ${colours.main}`;

describe("the style worlds", () => {
  it("are many, each with a short name of its own and parts that exist", () => {
    expect(STYLE_WORLDS.length).toBeGreaterThanOrEqual(120);
    expect(new Set(STYLE_WORLDS.map(({ name }) => name)).size).toBe(STYLE_WORLDS.length);
    for (const world of STYLE_WORLDS) {
      expect(world.name.length, world.name).toBeLessThanOrEqual(28);
      expect(world.signature.length, world.name).toBeLessThanOrEqual(MAX_SIGNATURE);
      expect(parseStyle({ ...world }, []), world.name).toEqual((({ suits: _suits, tone: _tone, ...style }) => style)(world));
    }
    for (const key of Object.keys(FONT_PAIRS)) expect(key.length).toBeLessThan(25);
    expect(new Set(STYLE_WORLDS.flatMap(({ name }) => IDS.map((id) => worldNamed(name, "", id)!.fonts))).size).toBeGreaterThan(55);
  });

  it("are readable by day and at night", () => {
    const weak: string[] = [];
    for (const { name } of STYLE_WORLDS) for (const id of [...IDS, "a", "b", "c", "d"]) {
      const { colours } = worldNamed(name, "", id)!;
      const theme = paletteFrom(colours.main, colours.strength, colours.second);
      for (const mode of ["light", "dark"] as const) {
        const tokens = kitTokens(theme, mode);
        const pairs = [["foreground", "background"], ["foreground", "card"], ["muted-foreground", "background"], ["muted-foreground", "card"], ["primary-foreground", "primary"], ["sidebar-foreground", "sidebar"], ["field-foreground", "field-1"], ["field-foreground", "field-2"]];
        for (const [front, on] of pairs) if (contrastRatio(tokens[front], tokens[on]) < 4.5) weak.push(`${name} ${mode} ${front} on ${on}`);
      }
    }
    expect(weak).toEqual([]);
  });
});

describe("worldsFor", () => {
  it.each(BARE)("gives ten projects with the same few words ten looks: %s", (words) => {
    const first = IDS.map((id) => worldsFor(words, id)[0]);
    expect(new Set(first.map(look)).size).toBe(10);
    expect(new Set(first.map(({ name }) => name)).size).toBeGreaterThanOrEqual(6);
    for (const id of IDS) {
      const worlds = worldsFor(words, id);
      expect(worlds).toEqual(worldsFor(words, id));
      expect(new Set(worlds.map(({ name }) => name)).size).toBe(6);
      for (const { kit } of worlds) expect(isSite(words) ? DESIGN_KITS[kit].site : DESIGN_KITS[kit].site !== "only", `${words}: ${kit}`).toBeTruthy();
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
