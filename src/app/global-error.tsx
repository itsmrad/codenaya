"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

import { CodenayaLogo } from "@/components/codenaya-logo";

// Replaces the root layout, so no providers, fonts or globals.css are loaded:
// plain elements with the app's light/dark tokens copied into a <style> tag.
// Mirrors `ErrorRetryView` (headline, one line, Try again + Back to home).
const STYLES = `
  :root { --bg: #fbfcfd; --fg: #0e1526; --muted: #55617a; --border: rgba(14,21,38,.16); --primary: #0e1526; --primary-fg: #fbfcfd; --ring: #3e8ede; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0b1326; --fg: #dce8ff; --muted: #93a4c7; --border: rgba(220,232,255,.16); --primary: #ffd23f; --primary-fg: #0e1526; --ring: #6fb1f2; }
  }
  body { margin: 0; background: var(--bg); color: var(--fg); font-family: ui-sans-serif, system-ui, sans-serif; }
  main { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1rem; padding: 0 1rem; text-align: center; }
  .mark { display: flex; padding: .5rem; border-radius: .75rem; background: #0e1526; color: #fbfcfd; }
  h1 { margin: 0 0 .5rem; font-size: 1.25rem; font-weight: 600; }
  p { margin: 0; max-width: 28rem; font-size: .875rem; color: var(--muted); }
  .actions { display: flex; gap: .5rem; }
  .btn { display: inline-flex; align-items: center; height: 2rem; padding: 0 .75rem; border-radius: .5rem; border: 1px solid var(--border); background: transparent; color: var(--fg); font: inherit; font-size: .875rem; font-weight: 500; text-decoration: none; cursor: pointer; }
  .btn.primary { background: var(--primary); border-color: var(--primary); color: var(--primary-fg); }
  .btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
`;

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
          <span className="mark">
            <CodenayaLogo size={32} />
          </span>
          <div>
            <h1>Something went wrong</h1>
            <p>Codenaya hit an unexpected error. Try again, or head back home.</p>
          </div>
          <div className="actions">
            <button type="button" className="btn primary" onClick={() => retry()}>
              Try again
            </button>
            {/* A plain anchor: there is no router outside the root layout. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a className="btn" href="/">
              Back to home
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
