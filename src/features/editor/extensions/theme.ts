import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";

export const customTheme = EditorView.theme({
  "&": {
    outline: "none !important",
    height: "100%",
    backgroundColor: "transparent !important",
  },
  ".cm-gutters": {
    backgroundColor: "transparent !important",
    backdropFilter: "blur(2px)",
    borderRight: "none",
  },
  ".cm-content": {
    fontFamily: "var(--font-nerd-mono), monospace",
    fontSize: "14px",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftWidth: "2px",
  },
  ".cm-scroller": {
    scrollbarWidth: "thin",
    scrollbarColor: "var(--input) transparent",
  },
  // Tooltips (selection actions, quick edit, autocomplete) use the app's popover tokens.
  ".cm-tooltip": {
    backgroundColor: "var(--popover) !important",
    color: "var(--popover-foreground) !important",
    border: "1px solid var(--input) !important",
  },
})

// Day and night palettes derived from the scene colours. Every token colour is at
// least 4.5:1 on the card and well surfaces, the active line and the selection
// (theme-contrast.test.ts).
export const EDITOR_PALETTES = {
  day: {
    ink: "#0e1526",
    stone: "#55617a",
    coral: "#a8341f",
    malibu: "#1f5fbf",
    whiskey: "#8a4b00",
    chalky: "#7a5c00",
    cyan: "#0b6a83",
    sage: "#2f5d3a",
    violet: "#7a4e7d",
    invalid: "#b32b17",
    cursor: "#1f6fd0",
    selection: "#d6e7fa",
    highlight: "#edf2f8",
  },
  night: {
    ink: "#ededed",
    stone: "#a1a1a1",
    coral: "#e9a7a0",
    malibu: "#7db8f4",
    whiskey: "#ffb27a",
    chalky: "#ffd23f",
    cyan: "#7fd3d9",
    sage: "#a8cf6a",
    violet: "#cfa8d2",
    invalid: "#ff8a75",
    cursor: "#52a8ff",
    selection: "#1a3350",
    highlight: "#1f1f1f",
  },
};

type Palette = typeof EDITOR_PALETTES.day;

const editorColors = (p: Palette, dark: boolean) => EditorView.theme({
  "&": { color: p.ink },
  ".cm-content": { caretColor: p.cursor },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: p.cursor },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: p.selection,
  },
  ".cm-panels": { backgroundColor: p.highlight, color: p.ink },
  ".cm-searchMatch": { backgroundColor: `${p.chalky}33`, outline: `1px solid ${p.chalky}` },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: `${p.chalky}1a` },
  ".cm-activeLine": { backgroundColor: `${p.malibu}10` },
  ".cm-selectionMatch": { backgroundColor: `${p.sage}1a` },
  "&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket": {
    backgroundColor: `${p.malibu}26`,
  },
  ".cm-gutters": { color: p.stone, border: "none" },
  ".cm-activeLineGutter": { backgroundColor: p.highlight },
  ".cm-foldPlaceholder": { backgroundColor: "transparent", border: "none", color: p.stone },
  ".cm-tooltip-autocomplete": {
    "& > ul > li[aria-selected]": { backgroundColor: p.highlight, color: p.ink },
  },
}, { dark });

// One tag-to-colour mapping, so code reads alike in both themes.
const highlightStyle = (p: Palette) => HighlightStyle.define([
  { tag: tags.keyword, color: p.violet },
  { tag: [tags.name, tags.deleted, tags.character, tags.propertyName, tags.macroName], color: p.coral },
  { tag: [tags.function(tags.variableName), tags.labelName], color: p.malibu },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: p.whiskey },
  { tag: [tags.definition(tags.name), tags.separator], color: p.ink },
  {
    tag: [tags.typeName, tags.className, tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace],
    color: p.chalky,
  },
  {
    tag: [tags.operator, tags.operatorKeyword, tags.url, tags.escape, tags.regexp, tags.link, tags.special(tags.string)],
    color: p.cyan,
  },
  { tag: [tags.meta, tags.comment], color: p.stone },
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.link, color: p.stone, textDecoration: "underline" },
  { tag: tags.heading, fontWeight: "bold", color: p.coral },
  { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], color: p.whiskey },
  { tag: [tags.processingInstruction, tags.string, tags.inserted], color: p.sage },
  { tag: tags.invalid, color: p.invalid },
]);

export const lightTheme = [
  editorColors(EDITOR_PALETTES.day, false),
  syntaxHighlighting(highlightStyle(EDITOR_PALETTES.day)),
];
export const darkTheme = [
  editorColors(EDITOR_PALETTES.night, true),
  syntaxHighlighting(highlightStyle(EDITOR_PALETTES.night)),
];
