"use client";

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

import { revealTheme } from "@/lib/reveal-theme";

/**
 * The landing page's own light/dark choice, separate from the app theme so it
 * never changes the dashboard or the IDE. It follows the visitor's local time,
 * dark at night, until they toggle it; that choice is remembered in this browser.
 */
type LandingTheme = "light" | "dark";

const STORAGE_KEY = "codenaya-landing-theme";
const listeners = new Set<() => void>();
// The choice for this page load, set only when storage refuses it.
let unsaved: LandingTheme | undefined;

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
};

/** Night where the visitor is, by their device's time zone: no location lookup or permission. LandingThemeScript repeats these hours. */
const byClock = (): LandingTheme => {
  const hour = new Date().getHours();
  return hour >= 20 || hour < 5 ? "dark" : "light";
};

// Storage can throw (private mode, blocked site data); fall back to the clock.
const read = (): LandingTheme => {
  if (unsaved) return unsaved;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "dark" || stored === "light" ? stored : byClock();
  } catch {
    return byClock();
  }
};

export const useLandingTheme = () => {
  const theme = useSyncExternalStore(subscribe, read, (): LandingTheme => "light");

  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    try {
      // Back to what the clock shows: follow the clock again.
      if (next === byClock()) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, next);
      unsaved = undefined;
    } catch {
      unsaved = next;
    }
    listeners.forEach((listener) => listener());
  };

  return { theme, toggle };
};

/**
 * Applies a stored choice, or the visitor's night, before the first paint, on the element it sits in.
 * React never runs a script it renders in the browser, and warns about one unless it is a data block.
 */
export const LandingThemeScript = () => (
  <script
    type={typeof window === "undefined" ? undefined : "text/plain"}
    suppressHydrationWarning
    dangerouslySetInnerHTML={{
      __html: `{let t,h=new Date().getHours();try{t=localStorage.getItem("${STORAGE_KEY}")}catch{}if(t==="dark"||t!=="light"&&(h>=20||h<5))document.currentScript.parentElement.classList.replace("light","dark")}`,
    }}
  />
);

/** The navbar's sun/moon button for the landing theme. */
export const LandingThemeToggle = ({ theme, onToggle }: { theme: LandingTheme; onToggle: () => void }) => (
  <button
    type="button"
    onClick={(event) => revealTheme(event, onToggle)}
    aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
    className="flex size-10 items-center justify-center rounded-md text-foreground transition-colors outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring"
  >
    {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
  </button>
);
