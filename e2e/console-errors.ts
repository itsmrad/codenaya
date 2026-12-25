import type { Page } from "@playwright/test";

/** CI builds the public pages with addresses that can't exist, for Clerk and Convex. */
const UNREACHABLE = "placeholder.invalid";

/**
 * Records console errors and uncaught page errors. Call before navigating;
 * read the returned array after the page has settled.
 */
export const collectConsoleErrors = (page: Page): string[] => {
  const errors: string[] = [];

  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = `${message.text()} (${message.location().url})`;
    if (!text.includes(UNREACHABLE)) errors.push(text);
  });
  page.on("pageerror", (error) => {
    if (!error.message.includes(UNREACHABLE)) errors.push(error.message);
  });

  return errors;
};
