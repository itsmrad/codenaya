import { describe, expect, it } from "vitest";

import { NEXT_APP_STARTER } from "../next-starter";
import { VITE_REACT_STARTER } from "../vite-starter";
import { bannedStyles, bannedStylesWarning, isPurple } from "./banned-styles";

const file = (content: string, path = "src/App.tsx") => ({ path, content });
const found = (content: string, words = "habit tracker", path?: string) => bannedStyles([file(content, path)], words).length;

describe("bannedStyles", () => {
  it.each(["#7c3aed", "#63f", "#6366f1", "#a855f7", "oklch(0.56 0.22 280)", "oklch(56% 0.22 280)", "hsl(262 83% 58%)", "rgb(124, 58, 237)", "rgba(124, 58, 237, 0.5)"])(
    "knows %s as purple", (color) => expect(isPurple(color)).toBe(true));

  it.each(["#2563eb", "#0f172a", "#f5f3ff", "#ec4899", "#fff", "oklch(0.98 0.004 280)", "oklch(0.55 0.2 255)", "hsl(221 83% 53%)", "rgb(var(--x))", "oklch(from var(--primary) l c h)"])(
    "leaves %s alone", (color) => expect(isPurple(color)).toBe(false));

  it.each([
    'className="bg-violet-600"', 'className="from-indigo-500"', "--primary: oklch(0.56 0.22 280);", "color: rebeccapurple;", '{ key: "violet", label: "Sky" }',
    'className="bg-gradient-to-r from-primary"', 'className="bg-linear-to-br"', 'className="bg-radial"', "background: radial-gradient(circle, red, blue);",
    '<linearGradient id="a">', 'className="absolute blur-3xl"',
  ])("reports %s with its file and line", (line) => {
    expect(bannedStyles([file(`const a = 1;\n  ${line}`)], "habit tracker")).toEqual([`src/App.tsx:2: ${line}`]);
  });

  it.each([
    'className="bg-primary text-foreground"', "mask-image: linear-gradient(black, transparent);", 'className="backdrop-blur-2xl"', "// a gradient is banned",
    "const violet = 1;",
  ])("does not report %s", (line) => expect(found(line)).toBe(0));

  it("reads only the app's own page sources", () => {
    expect(found("bg-violet-600", "", "README.md")).toBe(0);
    expect(found("#7c3aed", "", "package-lock.json")).toBe(0);
    expect(found("--primary: #7c3aed;", "", "src/index.css")).toBe(1);
  });

  it("finds nothing in the starters", () => {
    expect(bannedStyles([...VITE_REACT_STARTER, ...NEXT_APP_STARTER], "")).toEqual([]);
  });

  it("allows what the user asked for, and only that", () => {
    expect(found("bg-violet-600", "Make it Purple please")).toBe(0);
    expect(found("bg-gradient-to-r", "a hero with a gradient")).toBe(0);
    expect(found("bg-violet-600", "a hero with a gradient")).toBe(1);
    expect(found("bg-violet-600", "No gradients, but purple buttons")).toBe(0);
  });

  it.each([
    "I do not want you to use purple gradient or purple themes", 'In your words: "no purple gradients"', "replace the purple with green", "without any violet",
  ])("does not take a ban for a wish: %s", (words) => expect(found("bg-violet-600", words)).toBe(1));

  it("lists a few lines and counts the rest", () => {
    const warning = bannedStylesWarning(Array.from({ length: 15 }, (_, i) => `src/a.tsx:${i}: x`));
    expect(warning.match(/\n- src/g)).toHaveLength(12);
    expect(warning).toContain("and 3 more lines");
  });
});
