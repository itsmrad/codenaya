import { defineConfig } from "@playwright/test";

import base from "./playwright.config";

/**
 * The specs in `e2e/` that need no account, against a finished build. CI runs them on every pull request with
 * placeholder keys (`.github/workflows/ci.yml`, "Public pages"): Clerk and Convex can't be reached, so what a
 * visitor sees without them is what is tested. By hand: `npm run build`, then this config.
 */
const port = 3114;
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  ...base,
  globalSetup: undefined,
  testMatch: [
    "auth-routes", "branding", "chatgpt-callback", "console-clean", "docs-help", "footer-legal", "landing", "landing-prompt",
    "marketing-navbar", "not-found", "pricing", "style-gallery", "text-contrast",
  ].map((name) => `${name}.spec.ts`),
  // Left out by name, not skipped: the check in CI refuses a skipped test.
  grepInvert: [
    // Need an account.
    /signed in|after sign-in|after signing in|signed-in home|missing project|on the dashboard|settings|showcase detail page/,
    // Need Clerk's own form, which comes from Clerk's servers.
    /branded sign-in page|landing links open|sign-in page$/,
    // The header offers "Sign in" outside the landing page once Clerk has answered.
    /every public route shares the header/,
    // Need the model list or published projects, which come from Convex.
    /hero composer controls fit|model picked signed out|shares its last row's bottom edge/,
  ],
  workers: process.env.CI ? 4 : 2,
  retries: 0,
  reporter: [["list"], ["github"], ["json", { outputFile: "test-results/public.json" }]],
  use: { ...base.use, baseURL },
  webServer: {
    command: `npx next start -p ${port}`,
    url: `${baseURL}/logo.svg`,
    timeout: 60_000,
    // Clerk's proxy wants a key to say "signed out". This one opens nothing.
    env: { CLERK_SECRET_KEY: "placeholder", NEXT_PUBLIC_APP_URL: baseURL },
  },
});
