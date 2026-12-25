# Browser harness

The real pages of the app in Chromium, WebKit and Firefox, without a backend, a login or a secret.

- `app/` is a Next app of its own that shows the pages from `src/app`. `next build` at the root never sees it.
- `fake/` stands in for Clerk (always signed in) and for Convex's connection. Everything else is the real code.
- The build uses Turbopack, like the live app.
- `harness.ts` runs the real functions of `convex/` with `convex-test`, in the memory of the test. A test puts
  rows in, opens the page, and what the user does in the browser changes those rows.
- `/api/*` and other hosts are answered by the test, never by a network.

`journeys/` holds what a user must always be able to do. CI runs those on every pull request, in Chromium on a wide
screen and a phone (`.github/workflows/ci.yml`).

CI runs everything, in all browsers, on its own (`.github/workflows/browser-harness.yml`) when a pull request
changes this folder, or on a push to a branch that starts with `browser-harness/`. The screenshots are the run's
artifact. Every test runs at 1440 and 390, light and dark; the map also at 768, in Chromium.

By hand: `npx next build browser-harness`, then `npx playwright test -c browser-harness`.
