/** Limits and rules of pinned pages (#349). Shared by the window, the route and Convex, so it stays free of path aliases. */

export const MAX_PINNED_PAGES = 5;
export const MAX_PIN_PATH_LENGTH = 200;
export const MAX_PIN_NOTE_LENGTH = 200;
export const COMPARISON_FAILED = "Something went wrong on our side. The next run tries again.";
export const PICTURE_FAILED = "The picture could not be taken. Try again.";

/** Off by default: each picture costs sandbox time. For the server; read per call. */
export const pinnedPagesEnabled = () => process.env.PINNED_PAGES_ENABLED === "true";

/** The same for the browser, as it was when the app was built (next.config.ts). */
export const showPinnedPages = () => process.env.SHOW_PINNED_PAGES === "true";

/** The page of the app that `input` names, without what follows a `?` or `#`. Null for anything but a path of the app itself. */
export const cleanPinPath = (input: string): string | null => {
  const text = input.trim();
  if (!text.startsWith("/")) return null;
  const base = "http://app.invalid";
  if (!URL.canParse(text, base)) return null;
  // A second slash or a backslash at the start would name another host.
  const { origin, pathname } = new URL(text, base);
  return origin === base && !pathname.startsWith("//") && pathname.length <= MAX_PIN_PATH_LENGTH ? pathname : null;
};
