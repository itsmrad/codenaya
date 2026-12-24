"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

// Replaces the root layout, so no providers, fonts or globals.css are loaded:
// plain elements with the app's light/dark tokens copied into a <style> tag.
// Mirrors `ErrorRetryView` (failed mark, headline, one line, Try again + Back to home).
const STYLES = `
  :root { --bg: #fbfcfd; --fg: #0e1526; --primary: #0e1526; --primary-fg: #fbfcfd; --ring: #3e8ede; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0b1326; --fg: #dce8ff; --primary: #ffd23f; --primary-fg: #0e1526; --ring: #6fb1f2; }
  }
  body { margin: 0; background: var(--bg); color: var(--fg); font-family: ui-sans-serif, system-ui, sans-serif; }
  main { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.5rem; padding: 0 1.5rem; text-align: center; }
  .mark { display: flex; color: var(--fg); }
  h1 { margin: 0 0 .75rem; font-size: 2.25rem; font-weight: 600; letter-spacing: -0.04em; }
  p { margin: 0; max-width: 36rem; font-size: 1.0625rem; line-height: 1.6; color: var(--fg); }
  .actions { display: flex; flex-direction: column; align-items: center; gap: .75rem; }
  .btn { display: inline-flex; align-items: center; height: 2.75rem; padding: 0 1.75rem; border-radius: .5rem; border: 0; background: var(--primary); color: var(--primary-fg); font: inherit; font-size: 1rem; font-weight: 600; text-decoration: none; cursor: pointer; }
  .quiet { color: var(--fg); font-size: 1rem; font-weight: 500; text-decoration: underline; text-underline-offset: 4px; }
  .btn:focus-visible, .quiet:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
`;

/** Still frame of the failed glyph, drawn here because this page cannot load the app CSS. */
const FailedMark = () => (
  <svg className="mark" viewBox="0 0 5 5" width="40" height="40" fill="currentColor" aria-hidden>
    <path d="M0 0h1v1h-1zM1 0a1 1 0 0 1 1 1h-1zM3 0m1 0v1h-1a1 1 0 0 1 1-1zM4 0h1v1h-1zM0 1h1v1a1 1 0 0 1-1-1zM1 1h1v1h-1zM3 1h1v1h-1zM4 1h1a1 1 0 0 1-1 1zM2 2h1v1h-1zM0 3m1 0v1h-1a1 1 0 0 1 1-1zM1 3h1v1h-1zM3 3h1v1h-1zM4 3a1 1 0 0 1 1 1h-1zM0 4h1v1h-1zM1 4h1a1 1 0 0 1-1 1zM3 4h1v1a1 1 0 0 1-1-1zM4 4h1v1h-1z" />
  </svg>
);

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <head>
        <title>Something went wrong — Codenaya</title>
        <style>{STYLES}</style>
      </head>
      <body>
        <main>
          <FailedMark />
          <div>
            <h1>Something went wrong</h1>
            <p>Codenaya hit an unexpected error. Try again, or head back home.</p>
          </div>
          <div className="actions">
            <button type="button" className="btn" onClick={() => retry()}>
              Try again
            </button>
            {/* A plain anchor: there is no router outside the root layout. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a className="quiet" href="/">
              Back to home
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
