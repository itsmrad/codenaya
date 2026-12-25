import { createElement } from "react";
import { prerender } from "react-dom/static";
import { expect, test, vi } from "vitest";

import { SiteNotFound } from "./site-not-found";

// What the App Router resolves next/dynamic to; Node gets the Pages Router's.
vi.mock("next/dynamic", async () => ({ default: (await import("next/dist/shared/lib/app-dynamic")).default }));
vi.mock("@/components/marketing-navbar", () => ({ MarketingNavbar: () => createElement("header") }));
vi.mock("@/components/app-navbar", () => ({ AppNavbar: () => null }));
vi.mock("@/components/landing/landing-prompt-composer", () => ({
  LandingPromptComposer: ({ restrictFree }: { restrictFree: boolean }) =>
    createElement("textarea", { "data-restrict-free": restrictFree }),
}));

test("the lazy 404 is complete in the server's HTML", async () => {
  const { prelude } = await prerender(createElement(SiteNotFound, { restrictFree: true }));
  const html = await new Response(prelude).text();

  expect(html).toMatch(/<h1[^>]*>Page not found<\/h1>/);
  expect(html).toContain('data-restrict-free="true"');
  // Streamed in late, it would stay invisible without JS.
  expect(html).not.toContain("<div hidden");
});
