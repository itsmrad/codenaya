import type { ITheme } from "@xterm/xterm";

// Day and night ANSI palettes, derived from the scene colours. Every colour is at
// least 4.5:1 on the card and well surfaces (theme-contrast.test.ts). The
// background is transparent so the terminal sits on its panel's own surface.
const darkTheme: ITheme = {
  background: "#00000000",
  foreground: "#ededed",
  cursor: "#ededed",
  cursorAccent: "#0a0a0a",
  selectionBackground: "#264f78",
  black: "#8f8f8f",
  red: "#ff8a75",
  green: "#8fd07f",
  yellow: "#ffd23f",
  blue: "#52a8ff",
  magenta: "#d3a6d6",
  cyan: "#7fd3d9",
  white: "#d4d4d4",
  brightBlack: "#a1a1a1",
  brightRed: "#ffab9b",
  brightGreen: "#b5e39f",
  brightYellow: "#ffe27a",
  brightBlue: "#9ccbf7",
  brightMagenta: "#e3c2e5",
  brightCyan: "#a8e4e8",
  brightWhite: "#ffffff",
};

const lightTheme: ITheme = {
  background: "#00000000",
  foreground: "#0e1526",
  cursor: "#0e1526",
  cursorAccent: "#ffffff",
  selectionBackground: "#d6e7fa",
  black: "#0e1526",
  red: "#a8341f",
  green: "#2f5d3a",
  yellow: "#7a5c00",
  blue: "#1f5fbf",
  magenta: "#7a4e7d",
  cyan: "#0b6a83",
  white: "#55617a",
  brightBlack: "#55617a",
  brightRed: "#8f2412",
  brightGreen: "#24522f",
  brightYellow: "#8a4b00",
  brightBlue: "#174a96",
  brightMagenta: "#673d6a",
  brightCyan: "#08566b",
  brightWhite: "#0e1526",
};

/** xterm colours matching the app theme (`resolvedTheme` from next-themes). */
export const getTerminalTheme = (resolvedTheme?: string): ITheme =>
  resolvedTheme === "light" ? lightTheme : darkTheme;
