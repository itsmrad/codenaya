import type { Page } from "@playwright/test";

/**
 * In CI, Clerk and Convex have addresses that can't exist, and Clerk reports so without naming its own
 * once it stops trying. The visitor counter is only there on Vercel.
 */
const UNREACHABLE = /placeholder\.invalid|code="failed_to_load_clerk_js"|localhost:\d+\/_vercel\/insights\//;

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
