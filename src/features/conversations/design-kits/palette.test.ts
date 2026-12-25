import { describe, expect, it } from "vitest";

import { contrastRatio as contrast } from "@/features/projects/theme";

import { bannedStyles, isPurple } from "../inngest/tools/banned-styles";
import { coloursInWords, wantsSoft } from "./colour-words";
import { DESIGN_KITS, designKitNote, designKitSection, kitTheme, kitTokens, openingPalette, type DesignKitName } from "./index";
import { FIELD_TEXT, paletteFrom, toOklch } from "./palette";
import { STYLE_WORLDS } from "./style";

const hsl = (hue: number, saturation: number, lightness: number) => {
  const part = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = lightness - saturation * Math.min(lightness, 1 - lightness) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  };
  return `#${part(0)}${part(8)}${part(4)}`.toUpperCase();
};
const SWEEP = Array.from({ length: 24 }, (_, i) => i * 15).flatMap((hue) => [[1, 0.5], [0.8, 0.85], [0.7, 0.25], [0.35, 0.55]].map(([s, l]) => hsl(hue, s, l)));
const PLAIN = { white: "#FFFFFF", black: "#000000", ink: "#141414", grey: "#808080", silver: "#C3C7CB", brown: "#7C5236", beige: "#EBDFC9", cream: "#FBF1DC", gold: "#D4A62A", maroon: "#7B1F2E", navy: "#1F3A63", yellow: "#FFFF00", neon: "#39FF14", babyPink: "#F4C2CB" };
const COLOURS = [...SWEEP, ...Object.values(PLAIN)];
const STRENGTHS = ["soft", "normal", "strong"] as const;

describe("paletteFrom", () => {
  it.each(STRENGTHS)("is readable for every colour, %s, in both modes, alone and in pairs", (strength) => {
    const weak: string[] = [];
    for (const [index, main] of COLOURS.entries()) for (const second of [undefined, COLOURS[(index * 7 + 3) % COLOURS.length]]) {
      const theme = paletteFrom(main, strength, second);
      const [, , text, quiet, accent] = theme.light;
      const more = strength === "soft" ? [accent, ...theme.fields].flatMap((on) => [[text, on], [quiet, on]]) : [];
      for (const [front, on] of more) if (contrast(front, on) < 4.5) weak.push(`${main} ${second} light ${front} on ${on}`);
      for (const mode of ["light", "dark"] as const) {
        const tokens = kitTokens(theme, mode);
        expect(theme.fields).toHaveLength(5);
        const pairs = [["foreground", "background"], ["foreground", "card"], ["foreground", "secondary"], ["muted-foreground", "background"], ["muted-foreground", "card"], ["muted-foreground", "muted"],
          ["primary-foreground", "primary"], ["sidebar-foreground", "sidebar"], ["sidebar-foreground", "sidebar-accent"], ["sidebar-primary-foreground", "sidebar-primary"],
          ...theme.fields.map((_, at) => ["field-foreground", `field-${at + 1}`])];
        for (const [front, on] of pairs) if (contrast(tokens[front], tokens[on]) < 4.5) weak.push(`${main} ${second} ${mode} ${front} ${tokens[front]} on ${on} ${tokens[on]} ${contrast(tokens[front], tokens[on]).toFixed(2)}`);
        if (contrast(tokens.ring, tokens.background) < 3) weak.push(`${main} ${mode} ring`);
        for (const ground of ["background", "card"]) if (contrast(tokens.input, tokens[ground]) < 3) weak.push(`${main} ${mode} input on ${ground}`);
      }
    }
    expect(weak).toEqual([]);
  });

  it("makes a soft theme pale by day and dim at night, with a hue people see", () => {
    for (const main of COLOURS) {
      const { light, dark, fields, dimFields } = paletteFrom(main, "soft");
      for (const large of [light[0], light[1], light[4], ...fields]) expect(toOklch(large)[0], main).toBeGreaterThan(0.76);
      expect(toOklch(light[2])[0]).toBeGreaterThan(0.2);
      for (const [l, c] of [toOklch(dark![0]), toOklch(dark![1])]) { expect(l).toBeGreaterThan(0.25); expect(c).toBeLessThan(0.025); }
      for (const tone of [dark![2], dark![4], ...dimFields!]) expect(toOklch(tone)[0], main).toBeLessThan(0.91);
    }
    const [ground, , text, , accent] = paletteFrom(PLAIN.babyPink, "soft").light;
    for (const tone of [ground, text, accent]) expect(Math.abs(((toOklch(tone)[2] - toOklch(PLAIN.babyPink)[2] + 540) % 360) - 180), tone).toBeLessThan(12);
    expect(toOklch(ground)[1]).toBeGreaterThan(0.015);
  });

  it("keeps the named colour itself as the accent, and the second as the first field", () => {
    for (const main of [PLAIN.maroon, PLAIN.navy, PLAIN.gold, "#8CCBEE", "#F484AD"]) for (const strength of ["normal", "strong"] as const) expect(paletteFrom(main, strength).light[4]).toBe(main);
    expect(paletteFrom(PLAIN.maroon, "normal", PLAIN.gold)).toMatchObject({ light: expect.arrayContaining([PLAIN.maroon]), fields: expect.arrayContaining([PLAIN.gold]) });
    expect(paletteFrom(PLAIN.maroon, "normal", PLAIN.gold).fields[0]).toBe(PLAIN.gold);
    // Cream or black is a ground: the other one is the accent.
    expect(paletteFrom(PLAIN.cream, "normal", PLAIN.maroon).light[4]).toBe(PLAIN.maroon);
    const black = paletteFrom(PLAIN.ink, "normal", PLAIN.gold);
    expect([black.first, black.dark![4]]).toEqual(["dark", PLAIN.gold]);
  });

  it("makes no muddy field in any style: no mid grey, and deep browns end in a clean light tone", () => {
    const muddy = STYLE_WORLDS.flatMap(({ name, colours: { main, strength, second } }) => paletteFrom(main, strength, second).fields
      .filter((hex) => { const [l, c] = toOklch(hex); return c < 0.1 && l < 0.78; }).map((hex) => `${name} ${hex}`));
    expect(muddy).toEqual([]);
    // Black beside a colour is for text and lines; the colour keeps its place among the fields.
    expect(paletteFrom("#FF9731", "normal", PLAIN.ink).fields[1]).toBe("#FF9731");
  });

  it("brings no purple to people who named none", () => {
    for (const main of COLOURS) {
      const [, chroma, hue] = toOklch(main);
      if (isPurple(main) || (chroma > 0.02 && hue > 275 && hue < 330)) continue;
      for (const strength of STRENGTHS) {
        const { light, dark, fields, dimFields } = paletteFrom(main, strength);
        expect([...light, ...dark!, ...fields, ...(dimFields ?? [])].filter(isPurple), `${main} ${strength}`).toEqual([]);
      }
    }
  });
});

describe("coloursInWords", () => {
  it.each([
    ["a recipe box in baby pink", "#F4C2CB", "soft"], ["light sky blue water reminder, very soft on the eyes", "#8CCBEE", "soft"],
    ["lavender skincare tracker", "#CFC3EE", "soft"], ["for a six-year-old who loves green", "#4FA35A", "normal"], ["wedding page, royal, maroon and gold", "#7B1F2E", "normal", "#D4A62A"],
    ["bold red gym app", "#D2342E", "strong"], ["neon green please", "#39FF14", "strong"], ["navy, not too bright", "#1F3A63", "soft"], ["not too dark, lilac", "#CDB2E3", "soft"],
    ["a purple planner, nothing flashy", "#7E46B0", "soft"], ["mujhe gulabi rang ka app chahiye", "#F484AD", "normal"], ["halka neela app", "#8DB3E5", "soft"], ["ekta golapi diary", "#F484AD", "normal"],
    ["no pink, sky blue please", "#8CCBEE", "soft"], ["I don't like red, make it teal", "#14746F", "normal"], ["no pink, purple or red, but green", "#4FA35A", "normal"],
    ["I don't know phones well and I want a pink one", "#F484AD", "normal"], ["laal nahi, neela", "#2F74D0", "normal"], ["pink and white journal", "#F484AD", "normal"], ["white and pink journal", "#F484AD", "normal"],
    ["black and gold barber site", "#141414", "normal", "#D4A62A"], ["all white, very clean", "#FFFFFF", "normal"], ["cream and maroon menu", "#FBF1DC", "normal", "#7B1F2E"], ["in mint, for my flat", "#A9E2C6", "soft"], ["dark blue notes", "#1F3A63", "normal"],
    ["not pink but peach", "#FBC5A5", "soft"], ["my dog is brown, the app in teal", "#14746F", "normal"], ["it hurts my eyes, make it sky blue", "#8CCBEE", "soft"],
    ["light green recipe app", "#9ECCA4", "soft"], ["a green tea shop in brown", "#7C5236", "normal"],
  ] as [string, string, string, string?][])("%s", (words, main, strength, second) => {
    expect(coloursInWords(words)).toEqual({ main, strength, ...(second ? { second } : {}) });
  });

  it.each([
    "habit tracker", "ice cream shop", "a rose garden club", "gold price tracker", "invest in gold", "green tea shop", "Black Friday deals", "hair salon for Black women", "red panda facts", "whiteboard for my team",
    "orders for Mr Lal", "Neel's bakery", "kala academy", "no pink", "I hate purple", "without any blue", "golapi noy", "a site for my dog, he is black and brown", "she has blue eyes", "I run a yellow cab company", "no pink. Gold price tracker", "soft skills course",
  ])("names no colour in %j", (words) => expect(coloursInWords(words)).toBeNull());

  it("reads a long pasted text at once", () => {
    for (const text of ["a,".repeat(25_000), "name,red,two words,12,blue-ish,".repeat(1_600), "soft pink and ".repeat(3_600), "no pink, ".repeat(5_600), "he is black and ".repeat(3_200), "not pink but ".repeat(3_900), " ".repeat(50_000)]) {
      const start = performance.now();
      coloursInWords(text);
      wantsSoft(text);
      expect(performance.now() - start, text.slice(0, 20)).toBeLessThan(500);
    }
  });

  it("hears that something should be quiet for the eyes", () => {
    for (const words of ["not too dark", "nothing flashy", "it hurts my eyes", "easy on the eyes", "pastel colours", "soft and calm", "nothing loud or flashy"]) expect(wantsSoft(words), words).toBe(true);
    for (const words of ["software for invoices", "a gym app", "not soft at all", "bold colours", "traffic light timer"]) expect(wantsSoft(words), words).toBe(false);
  });

  it("lifts the ban on purple for each word that names one", () => {
    const named = (words: string) => bannedStyles([{ path: "src/index.css", content: "--primary: #7c3aed;" }], words);
    for (const word of ["purple", "lavender", "lavendar", "lilac", "violet", "mauve", "wisteria", "periwinkle", "indigo", "aubergine", "orchid", "plum", "jamuni", "baingani", "beguni", "fuchsia"]) expect(named(`my diary in ${word}`), word).toEqual([]);
    expect(named("not too dark, lavender")).toEqual([]);
    expect(named("no purple, baby pink")).toHaveLength(1);
    expect(named("pink and green.\nLater: not too dark, make it lavender")).toEqual([]);
  });
});

describe("a kit in the user's colours", () => {
  const NAMES = Object.keys(DESIGN_KITS) as DesignKitName[];
  /** Tokens, class names and code apart: what the text tells the agent. */
  const prose = (section: string) => section.replace(/^[\s\S]*?design direction of this new app is decided: [^:]*:/, "").split("Theme file, over")[0].split("It replaces the style guide")[0] + section.split(/Fonts: .*\n/)[1].split("```tsx")[0].replace("Light and dark:", "");

  // The edge under a button and the layer that makes words readable on a photo stay dark.
  const KEPT = /darker lower edge|plain dark layer|font-black/g;
  it.each(NAMES)("%s keeps nothing deep in a soft theme", (name) => {
    const section = designKitSection(name, "a", "soft baby pink");
    expect(prose(section).replace(KEPT, "")).not.toMatch(/near-black|\bdeep\b|\bdark(?:er)?\b(?! mode)|\bblack\b|\bink\b|\bbright\b|\bloud\b|\bstrong\b|\bwhite (?:page|sheet|thread|business)/i);
    const code = section.split("```tsx")[1];
    // A dark layer over a photo stays; the near-black fields and bands go.
    expect(code).not.toMatch(/\bbg-foreground(?![-/])|bg-field-foreground|className="dark |(?<![\w-])text-background/);
    expect(section).not.toContain(".dark { --background: #0");
    if (section.includes("function ThemeSwitch")) expect(section).toContain('with first="light"');
    expect(section.length).toBeLessThan(designKitSection(name, "a").length + 700);
  });

  it("uses the same colours in the note, the section and the first picture", () => {
    const { light, fields } = paletteFrom("#F4C2CB", "soft");
    for (const name of NAMES) {
      const note = designKitNote(name, "a", "my recipe box in baby pink");
      for (const hex of [light[0], light[4], fields[0]]) { expect(note).toContain(hex); expect(designKitSection(name, "a", "my recipe box in baby pink")).toContain(hex); }
      expect(openingPalette(name, "a", "my recipe box in baby pink")).toEqual(light);
    }
    const given = { main: "#7B1F2E", strength: "normal", second: "#D4A62A" } as const;
    expect(designKitSection("invitation", "a", "in baby pink", given)).toContain("--primary: #7B1F2E; ");
    expect(designKitSection("invitation", "a", "in baby pink", given)).toContain("--field-1: #D4A62A;");
  });

  it("leaves the kit's own colours when somebody read the request and found no wish", () => {
    const words = "I run a red wagon museum in green valley";
    const own = kitTheme(DESIGN_KITS["small-drawings"], "a").light;
    expect(designKitSection("small-drawings", "a", words, null)).toContain(`--background: ${own[0]};`);
    expect(designKitNote("small-drawings", "a", words, null)).toContain(own[4]);
    expect(openingPalette("small-drawings", "a", words, null)).toEqual(own);
    expect(designKitSection("small-drawings", "a", words)).not.toContain(`--background: ${own[0]};`);
  });

  it("opens in the mode the words ask for", () => {
    const first = (words: string, name: DesignKitName = "small-drawings") => designKitSection(name, "a", words).match(/with first="(\w+)"/)![1];
    expect(first("a recipe app")).toBe("system");
    expect(first("a recipe app, not too dark")).toBe("light");
    expect(first("a gym app, soft pastel colours", "night-lime")).toBe("light");
    expect(first("a gym app", "night-lime")).toBe("dark");
    expect(first("lavender journal in dark mode")).toBe("dark");
    expect(first("black and gold cards")).toBe("dark");
    expect(first("no dark mode, please")).toBe("light");
  });

  it("changes nothing for people who named no colour", () => {
    const section = designKitSection("small-drawings", "a", "a recipe app");
    expect(section).toContain("one deep coloured panel");
    expect(section).not.toContain("already hold the colours");
    expect(FIELD_TEXT).toBe("#11110F");
  });
});
