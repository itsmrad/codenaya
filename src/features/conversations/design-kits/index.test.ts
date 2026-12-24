import ts from "typescript";
import { describe, expect, it } from "vitest";

import { contrastRatio as contrast } from "@/features/projects/theme";

import { bannedStyles, isPurple } from "../inngest/tools/banned-styles";
import { DESIGN_KITS, designKitNote, designKitSection, kitTokens, pickDesignKit, type DesignKitName } from "./index";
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
    expect(Object.values(kit.theme).flat().filter((value) => value.startsWith("#") && isPurple(value))).toEqual([]);
    expect(kit.code).not.toMatch(/text-xs|text-\[1[0-3]px\]|opacity-\d+ disabled|disabled:opacity/);
  });

  it.each(["light", "dark"] as const)("is readable in %s, with the tokens as the model gets them", (mode) => {
    const tokens = kitTokens(kit, mode);
    const pairs = [
      ["foreground", "background"], ["card-foreground", "card"], ["primary-foreground", "primary"], ["secondary-foreground", "secondary"],
      ["muted-foreground", "background"], ["muted-foreground", "card"], ["muted-foreground", "muted"],
      ["sidebar-foreground", "sidebar"], ["sidebar-foreground", "sidebar-accent"], ["sidebar-primary-foreground", "sidebar-primary"],
      ...kit.theme.fields.map((_, index) => ["field-foreground", `field-${index + 1}`]),
    ];
    const weak = pairs.map(([text, on]) => [`${text} on ${on}`, contrast(tokens[text], tokens[on])] as const).filter(([, ratio]) => ratio < 4.5);
    expect(weak).toEqual([]);
    expect(contrast(tokens.primary, tokens.background)).toBeGreaterThanOrEqual(3);
  });

  it("only uses fields it has, and stays a short read", () => {
    for (const [, field] of kit.code.matchAll(/(?:bg|text|fill)-field-(\d)/g)) expect(Number(field)).toBeLessThanOrEqual(kit.theme.fields.length);
    // About 4 characters a token.
    expect(designKitSection(name).length).toBeLessThan(12_500);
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

  it("suits the subject and varies between projects", () => {
    expect(picks("website for a bakery")).toEqual(new Set(["drawn-site", "bright-shop"]));
    expect(picks("dashboard for a small gym")).toEqual(new Set(["warm-dashboard", "night-lime"]));
    expect(picks("habit tracker")).toEqual(new Set(["colour-blocks", "small-drawings"]));
    expect(picks("something for my uncle").size).toBe(4);
    expect(pickDesignKit("habit tracker", "a")).toBe(pickDesignKit("habit tracker", "a"));
  });

  it("has one theme button in apps, and none on sites", () => {
    for (const [name, { modes }] of KITS) {
      const section = designKitSection(name);
      expect(section.includes("function ThemeSwitch")).toBe(modes === undefined || modes === "dark first");
      if (modes === "one") expect(section).toContain("No theme switch");
    }
  });

  it("puts the user first in its text, and is empty without a kit", () => {
    expect(designKitSection(null)).toBe("");
    expect(designKitNote(null)).toBe("");
    expect(designKitNote("small-drawings")).toContain("Their sample (dinners for a week) is not my app");
    expect(designKitSection("arcade")).toContain("Only the user can change it: where their own words, references or bans");
  });
});
