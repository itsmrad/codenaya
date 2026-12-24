// @vitest-environment happy-dom
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LandingThemeScript, useLandingTheme } from "./landing-theme";

const KEY = "codenaya-landing-theme";
const store = new Map<string, string>();

/** What React shows, and what the script before the first paint shows: the two must agree, or the page flashes. */
const shown = async () => {
  let theme = "";
  const Probe = () => {
    theme = useLandingTheme().theme;
    return null;
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
  await act(async () => root.unmount());

  const script = renderToStaticMarkup(createElement(LandingThemeScript)).replace(/<\/?script[^>]*>/g, "");
  const frame = document.createElement("div");
  frame.className = "light";
  new Function("document", script)({ currentScript: { parentElement: frame } });
  return { react: theme, script: frame.className };
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  store.clear();
});

it.each([[4, "dark"], [5, "light"], [12, "light"], [19, "light"], [20, "dark"], [23, "dark"]])(
  "at %i:00 where the visitor is, shows %s",
  async (hour, theme) => {
    vi.useFakeTimers({ now: new Date(2026, 0, 1, hour), toFake: ["Date"] });
    expect(await shown()).toEqual({ react: theme, script: theme });
  },
);

it.each([[12, "dark"], [23, "light"]])("at %i:00 keeps a stored %s choice", async (hour, theme) => {
  vi.useFakeTimers({ now: new Date(2026, 0, 1, hour), toFake: ["Date"] });
  store.set(KEY, theme);
  expect(await shown()).toEqual({ react: theme, script: theme });
});
