import { z } from "zod";

import { contrastRatio, foregroundFor } from "@/features/projects/theme";

/**
 * The sketch of a new app (#347): words, colours and a layout a small model picks from
 * the first prompt, drawn by our own component until the real app is there. The model
 * never writes markup, and everything it returns passes `sketchSchema` first.
 */

export const SKETCH_LAYOUTS = ["site", "dashboard", "list", "shop"] as const;

/** Faces every device has, so a sketch loads nothing. */
export const SKETCH_FONTS = ["sans", "serif", "rounded", "mono"] as const;

const words = z.string().trim().min(1);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);

/** What the model is asked for. */
export const sketchInputSchema = z.object({
  name: words.describe("The app's name: the user's, else a short plain one"),
  layout: z.enum(SKETCH_LAYOUTS).describe("site: pages to read; dashboard: numbers and tables; list: items to work through; shop: things to buy or book"),
  font: z.enum(SKETCH_FONTS),
  background: color.describe("#rrggbb"),
  surface: color.describe("#rrggbb for boxes, close to the background"),
  text: color.describe("#rrggbb, easy to read on background and surface"),
  accent: color.describe("#rrggbb for the main button"),
  menu: z.array(words).min(1).describe("2 to 5 page names, one or two words each"),
  headline: words.describe("At most 8 words"),
  intro: words.describe("One short sentence"),
  action: words.describe("The main button's label, at most 3 words"),
  sections: z
    .array(z.object({
      title: words.describe("At most 4 words"),
      items: z.array(z.object({ title: words, text: words.describe("At most 10 words") })).min(1).describe("2 to 4 items"),
    }))
    .min(1)
    .describe("2 to 4 parts of the main screen"),
});

/** Too long is cut, not refused: a model counts badly. After a whole word where there is one. */
const cut = (text: string, max: number) => {
  if (text.length <= max) return text;
  const start = text.slice(0, max - 1);
  const end = start.lastIndexOf(" ");
  return `${(end > max / 2 ? start.slice(0, end) : start).trim()}…`;
};
const reads = (text: string, ground: string) => contrastRatio(text, ground) >= 4.5;

/** What is stored and drawn. Passing it twice changes nothing. */
export const sketchSchema = sketchInputSchema.transform((sketch) => {
  const readable = reads(sketch.text, sketch.background) && reads(sketch.text, sketch.surface);
  const text = readable ? sketch.text : foregroundFor(sketch.background);
  return {
    ...sketch,
    text,
    // No text colour reads on two grounds that far apart.
    surface: reads(text, sketch.surface) ? sketch.surface : sketch.background,
    name: cut(sketch.name, 40),
    menu: sketch.menu.slice(0, 5).map((page) => cut(page, 20)),
    headline: cut(sketch.headline, 80),
    intro: cut(sketch.intro, 160),
    action: cut(sketch.action, 24),
    sections: sketch.sections.slice(0, 4).map(({ title, items }) => ({
      title: cut(title, 40),
      items: items.slice(0, 4).map((item) => ({ title: cut(item.title, 40), text: cut(item.text, 90) })),
    })),
  };
});

export type Sketch = z.infer<typeof sketchSchema>;
