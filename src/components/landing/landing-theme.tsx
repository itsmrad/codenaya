"use client";

import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

import { revealTheme } from "@/lib/reveal-theme";

/**
 * The landing page's own light/dark choice, separate from the app theme so it
 * never changes the dashboard or the IDE. Light until the visitor toggles it;
 * remembered in this browser.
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

// Storage can throw (private mode, blocked site data); fall back to light.
const read = (): LandingTheme => {
  if (unsaved) return unsaved;
  try {
    return localStorage.getItem(STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
};

export const useLandingTheme = () => {
  const theme = useSyncExternalStore(subscribe, read, (): LandingTheme => "light");

  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    try {
      localStorage.setItem(STORAGE_KEY, next);
      unsaved = undefined;
    } catch {
      unsaved = next;
    }
    listeners.forEach((listener) => listener());
  };

  return { theme, toggle };
};

/**
 * Applies a stored dark choice before the first paint, on the element it sits in.
 * React never runs a script it renders in the browser, and warns about one unless it is a data block.
 */
export const LandingThemeScript = () => (
  <script
    type={typeof window === "undefined" ? undefined : "text/plain"}
    suppressHydrationWarning
    dangerouslySetInnerHTML={{
      __html: `try{if(localStorage.getItem("${STORAGE_KEY}")==="dark")document.currentScript.parentElement.classList.replace("light","dark")}catch{}`,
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
