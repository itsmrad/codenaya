import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SKETCH_LAYOUTS } from "../sketch";
import SketchCover from "./sketch-cover";

const SKETCH = {
  name: "Leaf", layout: "list", font: "sans", background: "#ffffff", surface: "#f4f4f4", text: "#111111", accent: "#0a7a4b",
  menu: ["Plants", "Calendar"], headline: "Water on time", intro: "Your plants, in one place.", action: "Add plant",
  sections: [{ title: "Today", items: [{ title: "Fern", text: "Water now" }] }, { title: "Later", items: [{ title: "Cactus", text: "In May" }] }],
};
const render = (content: unknown) => renderToStaticMarkup(createElement(SketchCover, { content, step: "Writing the first page" }));

describe("SketchCover", () => {
  it.each(SKETCH_LAYOUTS)("draws a %s with the whole sketch, under a bar that says it is one", (layout) => {
    const html = render({ ...SKETCH, layout });
    for (const words of ["Leaf", "Calendar", "Water on time", "Add plant", "Fern", "Cactus", "Writing the first page"]) expect(html).toContain(words);
    expect(html).toContain("Sketch, not your app yet. Codenaya is building the real one.");
    // The drawing is out of reach of keyboard and screen readers.
    expect(html.indexOf('aria-hidden="true"')).toBeGreaterThan(html.indexOf("not your app yet"));
    expect(html).not.toMatch(/<(?:a|button|input|img|script|iframe)\b/);
  });

  it("shows markup in the words as words", () => {
    const html = render({ ...SKETCH, headline: "<img src=x onerror=alert(1)>" });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("draws nothing from content that is no sketch", () => {
    expect(render({ ...SKETCH, accent: "url(https://example.com)" })).toBe("");
    expect(render(null)).toBe("");
  });

  it("moves only for those who allow motion", () => {
    expect(render(SKETCH).match(/(?<!motion-safe:)\banimate-\w+/g)).toBeNull();
  });
});
