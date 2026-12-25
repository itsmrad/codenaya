import { describe, expect, it } from "vitest";

import { toHex } from "@/features/projects/theme";

import { DESIGN_KITS } from "../../design-kits";
import type { DesignKit } from "../../design-kits/kit";
import { NEXT_APP_STARTER } from "../next-starter";
import { TANSTACK_START_STARTER } from "../tanstack-start-starter";
import { VITE_REACT_STARTER } from "../vite-starter";
import { designFaults } from "./design-check";

const file = (path: string, content: string) => ({ path, content });
const faults = (content: string, words = "clinic app", path = "src/pages/home.tsx") => designFaults([file(path, content)], words);
const theme = (root: string, dark = "") => faults(`:root { ${root} }\n.dark { ${dark} }`, "clinic app", "src/index.css");

describe("designFaults", () => {
  it("finds nothing in our own starters", () => {
    for (const starter of [VITE_REACT_STARTER, NEXT_APP_STARTER, TANSTACK_START_STARTER]) expect(designFaults([...starter], "todo app")).toEqual([]);
  });

  it("lists text under 14px with its line", () => {
    const [found, ...rest] = faults('<main>\n<p className="mt-2 text-xs">a</p>\n<p className="md:text-[13px]">b</p>\n<p className="text-[0.8rem]">c</p>\n</main>');
    expect(rest).toEqual([]);
    for (const line of [2, 3, 4]) expect(found).toContain(`src/pages/home.tsx:${line}: `);
    expect(faults(".note { font-size: 12px; }", "clinic app", "src/index.css")).toHaveLength(1);
  });

  it.each([
    '<p className="text-sm text-[14px] text-[0.875rem] text-[clamp(26px,3vw,42px)]">',
    '<text fontSize="9">', "const text = { xs: 1 }; // text-xs-like names", '<i className="h-[10px]" />',
  ])("leaves %s alone", (line) => {
    expect(faults(line)).toEqual([]);
  });

  it("leaves small text alone when the user asked, in shadcn's parts, and where the theme makes text-xs larger", () => {
    const small = '<p className="text-xs" />';
    expect(faults(small, "a dense trading screen")).toEqual([]);
    expect(faults(small, "dashboard for a small gym")).toHaveLength(1);
    expect(faults(small, "clinic app", "src/components/ui/badge.tsx")).toEqual([]);
    expect(designFaults([file("src/index.css", "@theme inline { --text-xs: 0.875rem; }"), file("src/a.tsx", small)], "clinic app")).toEqual([]);
  });

  it("measures the theme's colours in light and dark, and follows var()", () => {
    expect(theme("--background: #fff; --foreground: #111; --muted-foreground: #aaa;")).toEqual([
      expect.stringContaining("src/index.css, light: --muted-foreground on --background is 2.3:1"),
    ]);
    expect(theme("--background: #fff; --foreground: #111;", "--background: #222;")).toEqual([expect.stringContaining("dark: --foreground on --background")]);
    expect(theme("--ink: hsl(0 0% 90%); --card: oklch(1 0 0); --card-foreground: var(--ink);")).toEqual([expect.stringContaining("--card-foreground on --card")]);
  });

  it("says nothing about colours it cannot read", () => {
    expect(theme("--background: #fff; --foreground: color-mix(in oklab, white, black 5%); --card: #ffffff80; --card-foreground: #fff;")).toEqual([]);
  });

  it("wants a sidebar of links to collapse", () => {
    const sidebar = '<aside className="w-60"><nav><NavLink to="/">Today</NavLink></nav></aside>';
    expect(faults(sidebar)).toEqual([expect.stringContaining("src/pages/home.tsx: the sidebar cannot collapse")]);
    expect(faults(sidebar, "clinic app with a fixed sidebar")).toEqual([]);
    expect(faults(sidebar + '<button aria-label="Collapse sidebar" />')).toEqual([]);
    expect(faults("<aside><h2>Related posts</h2></aside>")).toEqual([]);
  });

  it("finds what is left of the kit's example, unless the app is about the same", () => {
    const left = (content: string, words: string) => designFaults([file("src/App.tsx", content)], words, "clean-table");
    expect(left("<h2>To pack</h2>", "repairs for a bike workshop")).toEqual([expect.stringContaining('"To pack" is from the example (a shop\'s orders)')]);
    expect(left("<h2>To pack</h2>", "orders of my wine shop")).toEqual([]);
    expect(left("<h2>To fix</h2>", "repairs for a bike workshop")).toEqual([]);
    expect(designFaults([file("src/App.tsx", "<h2>To pack</h2>")], "repairs for a bike workshop")).toEqual([]);
  });

  it("wants every drawing place filled, whatever the subject", () => {
    const place = "const ART = {}; // DRAW HERE: 3 to 6 entries";
    expect(designFaults([file("src/App.tsx", place)], "a small shop", "bright-shop")).toEqual([expect.stringContaining("DRAW HERE comment is still there")]);
  });

  it("knows a drawing that came with a kit", () => {
    const kit: DesignKit = DESIGN_KITS["bright-shop"];
    const { code } = kit;
    const drawing = 'd="M12 30C20 10 40 10 48 30S20 50 12 30Z"';
    kit.code = `<path ${drawing} />`;
    expect(designFaults([file("src/App.tsx", `<path ${drawing} fill="red" />`)], "website for a bakery", "bright-shop")).toEqual([expect.stringContaining("this drawing is from the example")]);
    kit.code = code;
  });

  it("lets an app keep the finished drawing its kit told it to copy", () => {
    for (const { code } of (DESIGN_KITS.invitation as DesignKit).drawings!) expect(designFaults([file("src/components/drawing.tsx", code)], "birthday party page", "invitation")).toEqual([]);
  });

  it.each([
    ["oklch(1 0 0)", "#ffffff"], ["oklch(62.8% 0.2577 29.23)", "#ff0000"], ["hsl(221 83% 53%)", "#2463eb"], ["rgb(1, 2, 3)", "#010203"],
    ["#ABC", "#aabbcc"], ["rgb(0 0 0 / 50%)", null], ["red", null],
  ])("reads %s", (color, hex) => {
    expect(toHex(color)).toBe(hex);
  });
});
