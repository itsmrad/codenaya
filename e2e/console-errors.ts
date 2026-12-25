import type { Page } from "@playwright/test";

/** In CI, Clerk and Convex have addresses that can't exist. The visitor counter is only there on Vercel. */
const UNREACHABLE = /placeholder\.invalid|localhost:\d+\/_vercel\/insights\//;

/**
 * Records console errors and uncaught page errors. Call before navigating;
 * read the returned array after the page has settled.
 */
export const collectConsoleErrors = (page: Page): string[] => {
  const errors: string[] = [];

  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = `${message.text()} (${message.location().url})`;
    if (!UNREACHABLE.test(text)) errors.push(text);
  });
  page.on("pageerror", (error) => {
    if (!UNREACHABLE.test(error.message)) errors.push(error.message);
  });

  return errors;
};
