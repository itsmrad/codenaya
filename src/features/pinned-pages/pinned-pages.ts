/** Limits and rules of pinned pages (#349). Shared by the window, the route and Convex, so it stays free of path aliases. */

export const MAX_PINNED_PAGES = 5;
export const MAX_PIN_PATH_LENGTH = 200;
export const MAX_PIN_NOTE_LENGTH = 200;
export const PICTURE_FAILED = "The picture could not be taken. Try again.";

/** Off by default: each picture costs sandbox time. Also read in the browser, so a change needs a new build. */
export const isPinnedPagesEnabled = () => process.env.NEXT_PUBLIC_PINNED_PAGES === "true";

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
