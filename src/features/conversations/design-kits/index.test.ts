import { existsSync, statSync } from "node:fs";

import { ArrowUp, ChevronRight, Moon, PanelLeft, Plus, Sun } from "lucide-react";
import { createElement, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { contrastRatio as contrast } from "@/features/projects/theme";
import { cn } from "@/lib/utils";

import { bannedStyles, isPurple } from "../inngest/tools/banned-styles";
import { DESIGN_KITS, designKitNote, designKitSection, isDesignKit, kitTheme, kitTokens, kitsByFit, pickDesignKit, type DesignKitName } from "./index";
import { SIDEBAR, THEME_SWITCH, type DesignKit } from "./kit";
import { worldNamed } from "./style";
import { KIT_NAMES, isPickableKit, kitPicture } from "./names";

const KITS = Object.entries(DESIGN_KITS) as [DesignKitName, DesignKit][];
const SEEDS = Array.from({ length: 40 }, (_, index) => `project${index}`);
/** Every kit the words can lead to, over many projects. */
const picks = (words: string) => new Set(SEEDS.map((seed) => pickDesignKit(words, seed)));

/** The kit's components, run as a server would: no window, no document. */
const load = (code: string) => {
  const js = ts.transpileModule(code, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const NavLink = ({ to, className, children }: { to: string; className: (state: { isActive: boolean }) => string; children: ReactNode }) => createElement("a", { href: to, className: className({ isActive: true }) }, children);
  const scope = { useEffect, useRef, useState, cn, NavLink, ArrowUp, ChevronRight, Moon, PanelLeft, Plus, Sun };
  const parts: Record<string, ComponentType<Record<string, unknown>>> = {};
  new Function("exports", "require", ...Object.keys(scope), js)(parts, () => jsxRuntime, ...Object.values(scope));
  return parts;
};

/** Places that read the browser while the page renders: not in an effect, a handler or a function a handler calls. */
const browserReads = (code: string) => {
  const source = ts.createSourceFile("kit.tsx", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node, later: boolean): void => {
    if (ts.isIdentifier(node) && /^(?:localStorage|sessionStorage|innerWidth|matchMedia|window|document)$/.test(node.text) && !later) found.push(node.parent.getText());
    const { parent } = node;
    const runsLater = ts.isArrowFunction(node) && (ts.isVariableDeclaration(parent) || ts.isJsxExpression(parent) || (ts.isCallExpression(parent) && parent.expression.getText() === "useEffect"));
    ts.forEachChild(node, (child) => visit(child, later || runsLater));
  };
  visit(source, false);
  return found;
};

describe.each(KITS)("%s", (name, kit) => {
  it("reads the browser only in effects and handlers", () => {
    expect(browserReads(`${kit.code}\n${THEME_SWITCH}`)).toEqual([]);
  });

  it("is code that parses, with nothing we ban", () => {
    const { diagnostics } = ts.transpileModule(kit.code, { fileName: "kit.tsx", reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX } });
    expect(diagnostics?.map(({ messageText }) => messageText)).toEqual([]);
    expect(bannedStyles([{ path: "src/kit.tsx", content: kit.code }], "")).toEqual([]);
    expect(kit.themes.flatMap((theme) => [...theme.light, ...(theme.dark ?? []), ...theme.fields, ...(theme.dimFields ?? [])]).filter(isPurple)).toEqual([]);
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

  it("keeps drawings their size in the shared Button, which shrinks an svg without a size class", () => {
    const code = `${kit.code}\n${kit.drawings?.map((drawing) => drawing.code).join("\n") ?? ""}`;
    // Own components that return a drawing; one that brings its size itself is safe anywhere.
    const drawn = [...code.matchAll(/(?:function|const) ([A-Z]\w*)[^\n]*(?:\n[^\n]*)?<svg [^\n]*/g)].filter(([text]) => !/<svg [^\n]*size-/.test(text)).map(([, component]) => component);
    for (const [button] of code.matchAll(/<(button|Button)\b[\s\S]*?<\/\1>/g))
      for (const [tag, name] of button.matchAll(/<([A-Za-z]+)\b[^\n]*?\/?>/g)) if (name === "svg" || drawn.includes(name)) expect(tag).toMatch(/size-/);
  });

  it("gives every form field a border one can see", () => {
    for (const theme of kit.themes) for (const mode of ["light", "dark"] as const) {
      const tokens = kitTokens(theme, mode);
      for (const ground of [tokens.background, tokens.card]) expect(contrast(tokens.input, ground), `${mode} ${tokens.input} on ${ground}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("holds no finished drawing", () => {
    // A curve this long is a picture, and small models hand on every picture they see.
    expect([...kit.code.matchAll(/\sd="([^"]{40,})"/g)].map(([, path]) => path)).toEqual([]);
  });

  it("only uses fields it has, and stays a short read", () => {
    for (const [, field] of kit.code.matchAll(/(?:bg|text|fill)-field-(\d)/g)) expect(Number(field)).toBeLessThanOrEqual(kit.themes[0].fields.length);
    // About 4 characters a token. The sticker book brings its drawings and the page they are placed on.
    const most = name === "sticker-book" ? 13_200 : 12_500;
    for (const seed of SEEDS.slice(0, 5)) for (const words of ["", "our wedding", "a birthday"]) expect(designKitSection(name, seed, words).length).toBeLessThan(most);
  });
});

describe("the invitation's drawings", () => {
  const codes = (DESIGN_KITS.invitation as DesignKit).drawings!.map(({ code }) => code);
  const { CAKE, TREE, HOUSE } = Object.assign({}, ...codes.map(load)) as unknown as Record<string, { still: ReactNode; spots: string[] }>;
  const boxes = [...renderToString(CAKE.still).matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" class="fill-card"/g)].map(([, ...box]) => box.map(Number));
  const leaves = [...renderToString(TREE.still).matchAll(/translate\((\d+) (\d+)\)/g)].map(([, x, y]) => [Number(x), Number(y)]);
  // The things are about 33 around their spot.
  const onCake = (x: number, y: number) => boxes.some(([left, top, width, height]) => x - 33 >= left && x + 33 <= left + width && y - 33 >= top && y + 33 <= top + height);
  const onTree = (x: number, y: number) => [[-60, 0], [60, 0], [0, -60], [0, 60]].every(([dx, dy]) => leaves.some(([a, b]) => Math.hypot(x + dx - a, y + dy - b) < 40));

  const [left, top, width, height] = renderToString(HOUSE.still).match(/d="M(\d+) (\d+)h(\d+)v(\d+)[^"]*" class="fill-card"/)!.slice(1).map(Number);
  const onHouse = (x: number, y: number) => x - 33 >= left && x + 33 <= left + width && y - 40 >= top && y + 40 <= top + height;

  it.each([["CAKE", CAKE, onCake], ["TREE", TREE, onTree], ["HOUSE", HOUSE, onHouse]] as const)("%s holds every one of its places, 80 apart", (_, { spots }, holds) => {
    const places = spots.map((spot) => spot.split(" ").map(Number));
    expect(places.length).toBeGreaterThanOrEqual(12);
    expect(places.filter(([x, y]) => !holds(x, y))).toEqual([]);
    expect(places.flatMap(([x, y], index) => places.slice(index + 1).filter(([a, b]) => Math.hypot(x - a, y - b) < 80))).toEqual([]);
  });
});

describe("the new looks for people", () => {
  const kit: DesignKit = DESIGN_KITS["sticker-book"];
  const book = load(`${kit.drawings![0].code}\n${kit.code}`);
  const names = Object.keys(book.STICKERS);

  it("draws every sticker with its white edge, in the theme's colours and nothing we ban", () => {
    expect(names).toEqual(["bear", "bunny", "cat", "flower", "bow", "star", "heart"]);
    for (const name of names) expect(renderToString(createElement(book.Sticker, { name }))).toContain('stroke="#FFF" stroke-width="18"');
    for (const animal of ["bear", "bunny", "cat"]) expect(renderToString(createElement(book.Mascot, { animal }))).toContain("<ellipse");
    expect(bannedStyles([{ path: "src/components/stickers.tsx", content: kit.drawings![0].code }], "")).toEqual([]);
  });

  it("shows what a choice is before it is picked", () => {
    // An invented choir votes on its songs.
    const stamp = (done: boolean) => renderToString(createElement(book.Stamp, { label: "Evening song", done, sticker: "star", onStamp: () => {} }));
    for (const html of [stamp(false), stamp(true)]) expect(html).toContain("<svg");
    expect(stamp(false)).toContain('aria-pressed="false"');
    expect(stamp(false)).not.toBe(stamp(true));
    expect(renderToString(createElement(book.Sticker, { name: "star" }))).toContain("size-full");
  });

  it("shows placed stickers with a name and keys, and works without any", () => {
    const page = (placed: object[]) => renderToString(createElement(book.StickerPage, { placed, onChange: () => {} }, "My day"));
    expect(page([{ id: "a", name: "bow", x: 10, y: 20 }])).toContain("bow sticker. Arrow keys move it, Delete takes it off");
    expect(page([])).toContain("Add a sticker");
  });

  it("keeps a tired person from counting and movement from those who turned it off", () => {
    const { code, rules } = DESIGN_KITS["calm-step"];
    expect(rules.join(" ")).toMatch(/no streaks, scores, countdowns/);
    for (const [name] of code.matchAll(/(?<!motion-safe:)animate-\S+/g)) expect(name).toBe("");
    const { OneStep } = load(code);
    expect(renderToString(createElement(OneStep, { inside: "Breathe", onDo: () => {}, onSkip: () => {} }))).toContain("That is enough for now.");
  });

  it("lets a long name take two lines in the header of a site", () => {
    const { SiteHeader } = load(DESIGN_KITS["sober-site"].code);
    expect(renderToString(createElement(SiteHeader, { name: "Lindqvist and Abernathy Tenancy", links: [] }))).toMatch(/whitespace-normal[^>]*>Lindqvist/);
  });
});

describe("the invitation's one drawing", () => {
  const given = (request: string) => [...designKitSection("invitation", "a", request).matchAll(/export const (CAKE|TREE|HOUSE)\b/g)].map(([, name]) => name);

  it.each([
    ["our wedding in June", "TREE"], ["Nora and Elias are getting married", "TREE"], ["engagement party", "TREE"], ["our wedding anniversary", "TREE"],
    ["birthday party page with rsvp", "CAKE"], ["birthday party in the garden for a couple of friends", "CAKE"], ["10 year anniversary of our choir", "CAKE"],
    ["invitation to our housewarming", "HOUSE"], ["street party with the neighbours", "HOUSE"], ["fundraiser for the school", "HOUSE"], ["a page for our guests", "HOUSE"], ["", "HOUSE"],
    ["a party, not a birthday", "HOUSE"],
  ])("for %j is %s, marked to be copied", (request, name) => {
    expect(given(request)).toEqual([name]);
    expect(designKitSection("invitation", "a", request)).toContain("drawing.tsx: copy this file as it is");
  });

  it("is code that parses, with nothing we ban", () => {
    for (const { code } of (DESIGN_KITS.invitation as DesignKit).drawings!) {
      expect(ts.transpileModule(code, { fileName: "drawing.tsx", reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.ReactJSX } }).diagnostics).toEqual([]);
      expect(bannedStyles([{ path: "src/drawing.tsx", content: code }], "")).toEqual([]);
      expect(browserReads(code)).toEqual([]);
    }
  });
});

describe("the style gallery", () => {
  // Not a failure: such a kit only stays out of the gallery. The run's output names it.
  for (const [name] of KITS) if (!KIT_NAMES[name]) it.todo(`a picture and a name for ${name}`);

  it.each(Object.entries(KIT_NAMES))("has a real kit and a small picture for %s", (name, label) => {
    expect(isDesignKit(name) && isPickableKit(name)).toBe(true);
    // Longer ones are cut on a phone's button.
    expect(label.length).toBeLessThanOrEqual(14);
    const file = `public${kitPicture(name as DesignKitName)}`;
    expect(existsSync(file), file).toBe(true);
    expect(statSync(file).size).toBeLessThanOrEqual(45 * 1024);
  });

  it("gives each kit a name of its own", () => {
    expect(new Set(Object.values(KIT_NAMES)).size).toBe(Object.keys(KIT_NAMES).length);
  });

  it("puts first what the words lead to by themselves, and leaves no kit out", () => {
    for (const words of ["", "website for a bakery", "a pixel art to-do list", "dashboard for a small gym", "a clinic app, not playful"]) {
      const order = kitsByFit(words);
      const own = picks(words);
      expect(new Set(order.slice(0, own.size)), words).toEqual(own);
      expect([...order].sort(), words).toEqual(Object.keys(DESIGN_KITS).sort());
    }
  });

  it("knows its kits and nothing else", () => {
    expect(isDesignKit("arcade")).toBe(true);
    for (const name of ["toString", "Arcade", "", null, undefined, 3, {}]) {
      expect(isDesignKit(name)).toBe(false);
      expect(isPickableKit(name)).toBe(false);
    }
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

  it("renders on a server, for starters that do that first", () => {
    expect(typeof window).toBe("undefined");
    expect(browserReads('const a = useState(() => localStorage.getItem("x"));')).toHaveLength(1);
    const { ThemeSwitch } = load(THEME_SWITCH);
    const { Sidebar } = load(SIDEBAR);
    const { ChatFrame } = load(DESIGN_KITS["friendly-chat"].code);
    const { PageList } = load(DESIGN_KITS["quiet-page"].code);
    expect(renderToString(createElement(ThemeSwitch, { first: "system" }))).toContain("Switch to dark");
    expect(renderToString(createElement(Sidebar, { name: "Orders", items: [{ to: "/", label: "Today", icon: Sun }] }))).toContain("Today");
    expect(renderToString(createElement(ChatFrame, { title: "Chats", chats: [], picked: "", open: true, onPick: () => {}, theme: null }))).toContain("Chats");
    expect(renderToString(createElement(PageList, { pages: [], picked: "", onPick: () => {}, onNew: () => {} }))).toContain("New page");
  });

  it("tells a Next.js project what to change", () => {
    expect(designKitSection("retro-dial", "a")).toContain('"use client"');
    for (const [name, { code }] of KITS) expect(designKitSection(name, "a").includes("project's own router")).toBe(code.includes("<NavLink"));
  });

  it("has one theme button in apps, and none on sites", () => {
    for (const [name, { modes }] of KITS) {
      const section = designKitSection(name, "a");
      expect(section.includes("function ThemeSwitch")).toBe(modes === undefined || modes === "dark first");
      if (modes === "one") expect(section).toContain("No theme switch");
    }
  });

  it("draws the ring to press in the border that is seen on every ground, not in a pale field", () => {
    const section = designKitSection("ribbon-rows", "a");
    expect(section).toContain("border-3 border-input");
    expect(section).not.toContain("borderColor");
  });

  it("sets big names in the heading face, never an address, and keeps the headline clear", () => {
    const world = worldNamed("Tea house at dusk", "", "a")!;
    for (const [name] of KITS) {
      const section = designKitSection({ ...world, kit: name }, "a");
      expect(section, name).toContain('[class*="[clamp"] { font-family: var(--font-display);');
      expect(section, name).toContain("No large e-mail address");
      expect(section, name).toContain("32px clear of what is above");
    }
  });

  it("asks for an outline first, and for a photo or type where a drawing would be bad", () => {
    for (const [name, { drawings }] of KITS) {
      if (drawings) continue;
      expect(designKitSection(name, "a")).toContain("first the outline");
      expect(designKitSection(name, "a")).toContain("large type on a flat field");
    }
  });

  it("leaves the sample's own functions behind, and starts what people can place beside the words", () => {
    for (const [name] of KITS) {
      const section = designKitSection(name, "a");
      expect(section).toContain("Leave out what this subject has no use for, even if named below");
      expect(section).toContain("What people can place starts in empty space, never on words, at 390px and 1440px");
      expect(designKitNote(name, "a")).toContain("a recipe book has no word count and no Focus button");
    }
  });

  it("puts the user first in its text, and is empty without a kit", () => {
    expect(designKitSection(null, "a")).toBe("");
    expect(designKitNote(null, "a")).toBe("");
    expect(designKitNote("small-drawings", "a")).toContain("draw those things yourself");
    expect(designKitNote("invitation", "a")).toContain("copy its file as it is, places included");
    expect(designKitSection("arcade", "a")).toContain("Only the user can change it: where their own words, references or bans");
  });
});
