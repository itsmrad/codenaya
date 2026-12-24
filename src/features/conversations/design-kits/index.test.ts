import ts from "typescript";
import { describe, expect, it } from "vitest";

import { contrastRatio as contrast } from "@/features/projects/theme";

import { bannedStyles, isPurple } from "../inngest/tools/banned-styles";
import { DESIGN_KITS, designKitNote, designKitSection, kitTheme, kitTokens, pickDesignKit, type DesignKitName } from "./index";
import type { DesignKit } from "./kit";

const KITS = Object.entries(DESIGN_KITS) as [DesignKitName, DesignKit][];
const SEEDS = Array.from({ length: 40 }, (_, index) => `project${index}`);
/** Every kit the words can lead to, over many projects. */
const picks = (words: string) => new Set(SEEDS.map((seed) => pickDesignKit(words, seed)));

describe.each(KITS)("%s", (name, kit) => {
  it("is code that parses, with nothing we ban", () => {
    const { diagnostics } = ts.transpileModule(kit.code, { fileName: "kit.tsx", reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX } });
    expect(diagnostics?.map(({ messageText }) => messageText)).toEqual([]);
    expect(bannedStyles([{ path: "src/kit.tsx", content: kit.code }], "")).toEqual([]);
    expect(kit.themes.flatMap((theme) => Object.values(theme).flat()).filter((value) => value.startsWith("#") && isPurple(value))).toEqual([]);
    expect(kit.code).not.toMatch(/text-xs|text-\[1[0-3]px\]|opacity-\d+ disabled|disabled:opacity/);
  });

  it.each(kit.themes.flatMap((theme, index) => (theme.dark ? (["light", "dark"] as const) : (["light"] as const)).map((mode) => ({ palette: index + 1, theme, mode }))))("is readable in palette $palette, $mode, with the tokens as the model gets them", ({ theme, mode }) => {
    const tokens = kitTokens(theme, mode);
    const pairs = [
      ["foreground", "background"], ["card-foreground", "card"], ["primary-foreground", "primary"], ["secondary-foreground", "secondary"],
      ["muted-foreground", "background"], ["muted-foreground", "card"], ["muted-foreground", "muted"],
      ["sidebar-foreground", "sidebar"], ["sidebar-foreground", "sidebar-accent"], ["sidebar-primary-foreground", "sidebar-primary"],
      ...theme.fields.map((_, index) => ["field-foreground", `field-${index + 1}`]),
    ];
    const weak = pairs.map(([text, on]) => [`${text} on ${on}`, contrast(tokens[text], tokens[on])] as const).filter(([, ratio]) => ratio < 4.5);
    expect(weak).toEqual([]);
    expect(contrast(tokens.primary, tokens.background)).toBeGreaterThanOrEqual(3);
    if (kit.code.includes("sidebar-primary")) expect(contrast(tokens["sidebar-primary"], tokens.sidebar)).toBeGreaterThanOrEqual(3);
  });

  it("has two or three palettes, each good for its code, and no green or blue accent", () => {
    expect([2, 3]).toContain(kit.themes.length);
    expect(new Set(kit.themes.map(({ fields }) => fields.length)).size).toBe(1);
    expect(new Set(kit.themes.map(({ dark }) => Boolean(dark))).size).toBe(1);
    // The green or blue channel may not lead the main colour of a light page.
    for (const { light } of kit.themes) {
      const [red, green, blue] = light[4].slice(1).match(/../g)!.map((pair) => parseInt(pair, 16));
      expect(Math.max(green, blue) - red, light[4]).toBeLessThan(20);
    }
  });

  it("puts no coloured frame around a big text box, and keeps an outline for high contrast mode", () => {
    for (const [box] of kit.code.matchAll(/<textarea[\s\S]*?\/>|<input[^\n]*aria-label="Message"[^\n]*/g)) {
      expect(box).toContain("outline-3 outline-transparent");
      expect(box).not.toMatch(/focus(?:-visible)?:(?:ring|outline)/);
    }
  });

  it("holds no finished drawing", () => {
    // A curve this long is a picture, and small models hand on every picture they see.
    expect([...kit.code.matchAll(/\sd="([^"]{40,})"/g)].map(([, path]) => path)).toEqual([]);
  });

  it("only uses fields it has, and stays a short read", () => {
    for (const [, field] of kit.code.matchAll(/(?:bg|text|fill)-field-(\d)/g)) expect(Number(field)).toBeLessThanOrEqual(kit.themes[0].fields.length);
    // About 4 characters a token.
    for (const seed of SEEDS.slice(0, 5)) expect(designKitSection(name, seed).length).toBeLessThan(12_500);
  });
});

describe("the kit a new app gets", () => {
  it("follows the look the user names", () => {
    expect(picks("professional habit tracker for a clinic")).toEqual(new Set(["warm-dashboard"]));
    expect(picks("a pixel art to-do list")).toEqual(new Set(["arcade"]));
    expect(picks("a luxury hotel website")).toEqual(new Set(["quiet-luxury"]));
    expect(picks("neo-brutalist portfolio")).toEqual(new Set(["loud-poster"]));
  });

  it("is none for a look no kit has", () => {
    for (const words of ["minimalist notes app", "a glassmorphism weather app"]) expect(picks(words)).toEqual(new Set([null]));
  });

  it("does not take a look the user turns down", () => {
    expect(picks("a budget app, not pixel art")).not.toContain("arcade");
    expect(picks("a clinic dashboard, never minimalist")).not.toContain(null);
  });

  it("does not send people to a tool for a word with two meanings", () => {
    for (const [words, wrong] of [
      ["website for my business", "plain-numbers"], ["landing page for my saas", "plain-numbers"], ["job board", "step-list"], ["music releases", "step-list"],
      ["5 stars reviews", "living-scene"], ["daily news", "ribbon-rows"], ["booking app for a yoga studio", "photo-names"], ["my stock portfolio", "photo-names"],
    ]) expect(picks(words), words).not.toContain(wrong);
    expect(picks("daily news")).toEqual(new Set(["front-page"]));
  });

  it("gives a website or landing page a kit for sites, and a tool one for tools", () => {
    const sites = KITS.filter(([, { site }]) => site).map(([name]) => name);
    for (const words of ["website for my business", "landing page for my saas", "landing page for my habit tracker", "a professional website", "web page for my dentist, clean and compact"]) {
      for (const name of picks(words)) expect(sites, words).toContain(name);
    }
    expect(picks("website for my business")).toEqual(new Set(["drawn-site", "software-site"]));
    for (const words of ["landing page for my saas", "website for our design agency", "a waitlist for my new AI tool"]) expect(picks(words), words).toEqual(new Set(["software-site"]));
    for (const words of ["software for invoices", "an app for my startup", "website for a bakery"]) expect(picks(words), words).not.toContain("software-site");
    expect(picks("website to track my habits")).toContain("ribbon-rows");
    expect(picks("revenue and churn dashboard")).not.toContain("drawn-site");
  });

  it("knows the third set by its subjects, and not by their other meanings", () => {
    for (const [words, right] of [["track applicants for our open roles", "side-panel"], ["a crm for my small firm", "side-panel"],
      ["team chat for our office", "friendly-chat"], ["chatbot for my shop", "friendly-chat"], ["booking app for padel courts", "booking-board"], ["rota for my cafe", "booking-board"],
      ["a place to write my notes", "quiet-page"], ["wiki for our team", "quiet-page"], ["community for hikers", "photo-feed"], ["restaurant reviews with friends", "photo-feed"],
      ["website for our wedding", "invitation"], ["birthday party page with rsvp", "invitation"], ["charity run for the shelter", "invitation"],
      ["podcast app for my show", "retro-dial"], ["a tea timer", "retro-dial"], ["playlist for road trips", "retro-dial"]] as const) expect(picks(words), words).toContain(right);
    for (const [words, wrong] of [["website with a contact page", "side-panel"], ["concert tickets", "side-panel"],
      ["nicer error messages", "friendly-chat"], ["website for my cafe with a chat", "friendly-chat"], ["notes on court cases", "booking-board"],
      ["release notes for each version", "quiet-page"], ["baby feed tracker", "photo-feed"], ["5 stars reviews", "photo-feed"],
      ["event log for my servers", "invitation"], ["third-party api keys", "invitation"], ["birthday reminders", "invitation"],
      ["form builder with radio buttons", "retro-dial"], ["photo album for my family", "retro-dial"], ["board for our sprint retro", "retro-dial"]] as const) expect(picks(words), words).not.toContain(wrong);
  });

  it("suits the subject and varies between projects", () => {
    expect(picks("website for a bakery")).toEqual(new Set(["drawn-site", "bright-shop"]));
    expect(picks("dashboard for a small gym")).toEqual(new Set(["warm-dashboard", "night-lime"]));
    expect(picks("habit tracker")).toEqual(new Set(["colour-blocks", "small-drawings", "ribbon-rows"]));
    expect(picks("weather app for my city")).toEqual(new Set(["living-scene"]));
    expect(picks("see my deployments and releases")).toEqual(new Set(["step-list"]));
    expect(picks("revenue and churn of my saas")).toEqual(new Set(["plain-numbers"]));
    expect(picks("portfolio for a photographer")).toContain("photo-names");
    expect(picks("something for my uncle").size).toBe(4);
    expect(pickDesignKit("habit tracker", "a")).toBe(pickDesignKit("habit tracker", "a"));
  });

  it("differs in colour between projects with the same kit, and stays the same for one project", () => {
    for (const [name, kit] of KITS) {
      expect(new Set(SEEDS.map((seed) => kitTheme(kit, seed).light.join())).size, name).toBe(kit.themes.length);
      expect(designKitSection(name, "a")).toBe(designKitSection(name, "a"));
      expect(designKitNote(name, "a")).toContain(kitTheme(kit, "a").light[4]);
    }
  });

  it("has one theme button in apps, and none on sites", () => {
    for (const [name, { modes }] of KITS) {
      const section = designKitSection(name, "a");
      expect(section.includes("function ThemeSwitch")).toBe(modes === undefined || modes === "dark first");
      if (modes === "one") expect(section).toContain("No theme switch");
    }
  });

  it("asks for an outline first, and for a photo or type where a drawing would be bad", () => {
    for (const [name] of KITS) {
      expect(designKitSection(name, "a")).toContain("first the outline");
      expect(designKitSection(name, "a")).toContain("large type on a flat field");
    }
  });

  it("puts the user first in its text, and is empty without a kit", () => {
    expect(designKitSection(null, "a")).toBe("");
    expect(designKitNote(null, "a")).toBe("");
    expect(designKitNote("small-drawings", "a")).toContain("draw those things yourself");
    expect(designKitSection("arcade", "a")).toContain("Only the user can change it: where their own words, references or bans");
  });
});
