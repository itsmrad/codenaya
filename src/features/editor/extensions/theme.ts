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
  ".cm-scroller": {
    fontFamily: "var(--font-nerd-mono), monospace",
    fontSize: "13.5px",
    lineHeight: "22px",
    scrollbarWidth: "thin",
    scrollbarColor: "var(--input) transparent",
  },
  ".cm-content": { padding: "5px 0" },
  ".cm-line": { padding: "0 6px 0 0" },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "34px", padding: "0" },
  // Fold arrows wait for the pointer; what is folded away keeps its arrow.
  ".cm-foldGutter .cm-gutterElement": { width: "18px", padding: "0 1px" },
  ".cm-foldGutter [data-open]": { opacity: 0 },
  ".cm-gutters:hover .cm-foldGutter [data-open]": { opacity: 1 },
  // The map beside the code shows while the editor is in use.
  ".cm-minimap-gutter": { opacity: 0, transition: "opacity 150ms", backgroundColor: "transparent !important" },
  "&:hover .cm-minimap-gutter, &.cm-focused .cm-minimap-gutter": { opacity: 1 },
  "&:not(.cm-focused) .cm-indent-markers::before": { display: "none" },
  "&:not(.cm-focused) .cm-activeLine, &:not(.cm-focused) .cm-activeLineGutter": { backgroundColor: "transparent" },
  "@media (max-width: 767px)": {
    ".cm-scroller": { fontSize: "13px" },
    ".cm-lineNumbers .cm-gutterElement": { minWidth: "28px" },
    ".cm-foldGutter .cm-gutterElement": { width: "12px", padding: "0" },
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftWidth: "2px",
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
    malibu: "#1b5db8",
    whiskey: "#8a4b00",
    chalky: "#7a5c00",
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
    malibu: "#8cc2f7",
    whiskey: "#ffb27a",
    chalky: "#ffd23f",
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

// One tag-to-colour mapping, so code reads alike in both themes. Names and operators stay in ink.
const highlightStyle = (p: Palette) => HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier, tags.self], color: p.malibu, fontWeight: "600" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.annotation], color: p.violet },
  { tag: [tags.string, tags.inserted, tags.regexp, tags.processingInstruction], color: p.sage },
  { tag: tags.number, color: p.whiskey, fontWeight: "500" },
  { tag: [tags.bool, tags.null, tags.atom, tags.color, tags.escape], color: p.whiskey },
  { tag: [tags.meta, tags.comment], color: p.stone },
  { tag: tags.strong, fontWeight: "bold" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.link, color: p.stone, textDecoration: "underline" },
  { tag: tags.heading, fontWeight: "bold" },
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
