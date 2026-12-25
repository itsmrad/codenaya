import { describe, expect, it } from "vitest";

import { contrastRatio } from "@/features/projects/theme";
import { sketchSchema } from "./sketch";

const SKETCH = {
  name: "Leaf", layout: "list", font: "sans", background: "#ffffff", surface: "#f4f4f4", text: "#111111", accent: "#0a7a4b",
  menu: ["Plants", "Calendar"], headline: "Water on time", intro: "Your plants, in one place.", action: "Add plant",
  sections: [{ title: "Today", items: [{ title: "Fern", text: "Water now" }] }],
};

describe("sketchSchema", () => {
  it("keeps a good sketch as it is, however often it is checked", () => {
    expect(sketchSchema.parse(SKETCH)).toEqual(SKETCH);
    expect(sketchSchema.parse(sketchSchema.parse(SKETCH))).toEqual(SKETCH);
  });

  it.each([
    ["a colour that is CSS", { accent: "url(https://example.com/x)" }],
    ["a colour with more behind it", { background: "#ffffff;position:fixed" }],
    ["a colour with a line break", { text: "#111111\n" }],
    ["an unknown layout", { layout: "<script>" }],
    ["an unknown font", { font: "https://example.com/a.woff2" }],
    ["no sections", { sections: [] }],
    ["an empty headline", { headline: "  " }],
  ])("refuses %s", (_, change) => {
    expect(sketchSchema.safeParse({ ...SKETCH, ...change }).success).toBe(false);
  });

  it("cuts what is too long and drops what it doesn't know", () => {
    const item = { title: "t".repeat(500), text: "x".repeat(500) };
    const sketch = sketchSchema.parse({
      ...SKETCH, html: "<img>", headline: "h".repeat(500), menu: Array(50).fill("m".repeat(99)),
      sections: Array(50).fill({ title: "s".repeat(500), items: Array(50).fill(item) }),
    });
    expect(sketch).not.toHaveProperty("html");
    expect(sketch.headline).toHaveLength(80);
    expect(sketch.menu).toHaveLength(5);
    expect(sketch.sections).toHaveLength(4);
    expect(sketch.sections[0].items).toHaveLength(4);
    expect(JSON.stringify(sketch).length).toBeLessThan(4_000);
  });

  it("cuts after a whole word", () => {
    const { action } = sketchSchema.parse({ ...SKETCH, action: "Book your table for tonight" });
    expect(action).toBe("Book your table for…");
  });

  it.each([
    ["text like its ground", { background: "#ffffff", surface: "#eeeeee", text: "#fafafa" }],
    ["grounds no one text reads on", { background: "#ffffff", surface: "#000000", text: "#111111" }],
  ])("makes %s readable", (_, colors) => {
    const { background, surface, text } = sketchSchema.parse({ ...SKETCH, ...colors });
    expect(contrastRatio(text, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(text, surface)).toBeGreaterThanOrEqual(4.5);
  });
});
