import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { EDITOR_PALETTES } from "@/features/editor/extensions/theme";
import { getTerminalTheme } from "@/lib/terminal-theme";

const css = readFileSync(join(__dirname, "globals.css"), "utf8").replace(/\r\n/g, "\n");

/** The hex tokens declared in the block that opens with `selector`. */
const tokens = (selector: string) => {
  const start = css.indexOf(`\n${selector} {`);
  const block = css.slice(start, css.indexOf("\n}", start + 1));
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]]),
  );
};

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

/** [text token, the surfaces it is used on] */
const TEXT_PAIRS: [string, string[]][] = [
  ["foreground", ["background", "card", "well"]],
  ["card-foreground", ["card"]],
  ["popover-foreground", ["popover"]],
  ["primary-foreground", ["primary"]],
  ["secondary-foreground", ["secondary"]],
  ["muted-foreground", ["background", "card", "popover", "muted", "accent", "sidebar", "well"]],
  ["accent-foreground", ["accent"]],
  ["brand-foreground", ["brand"]],
  ["brand-text", ["background", "card", "popover"]],
  ["destructive-foreground", ["destructive"]],
  ["destructive", ["background", "card", "destructive-surface"]],
  ["success", ["background", "card", "success-surface"]],
  ["warning", ["background", "card", "warning-surface"]],
  ["sidebar-foreground", ["sidebar"]],
  ["sidebar-primary-foreground", ["sidebar-primary"]],
  ["sidebar-accent-foreground", ["sidebar-accent"]],
];

describe.each([
  ["day", ":root,\n.light", "light"],
  ["night", ".dark", "dark"],
] as const)("%s colours", (name, selector, resolvedTheme) => {
  const t = tokens(selector);

  it.each(TEXT_PAIRS)("%s reads at 4.5:1", (text, surfaces) => {
    for (const surface of surfaces) {
      expect(contrast(t[text], t[surface]), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("has a focus ring at 3:1 on the background", () => {
    expect(contrast(t.ring, t.background)).toBeGreaterThanOrEqual(3);
  });

  it("keeps terminal text at 4.5:1", () => {
    const skip = new Set(["background", "cursor", "cursorAccent", "selectionBackground"]);
    for (const [key, colour] of Object.entries(getTerminalTheme(resolvedTheme))) {
      if (skip.has(key)) continue;
      for (const surface of [t.card, t.well]) {
        expect(contrast(colour as string, surface), key).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps editor text at 4.5:1", () => {
    const { cursor, selection, highlight, ...text } = EDITOR_PALETTES[name];
    expect(contrast(cursor, t.card), "cursor").toBeGreaterThanOrEqual(3);
    for (const [key, colour] of Object.entries(text)) {
      for (const surface of [t.card, t.well, selection, highlight]) {
        expect(contrast(colour, surface), `${key} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
