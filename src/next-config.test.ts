import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { describe, expect, it } from "vitest";

import nextConfig from "../next.config";

describe("next.config security headers", () => {
  it("sends the security headers on every route and hides X-Powered-By", async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    const rules = (await nextConfig.headers?.()) ?? [];
    const catchAll = rules.find((rule) => rule.source === "/:path*" && !rule.has);
    const headers = Object.fromEntries(
      (catchAll?.headers ?? []).map(({ key, value }) => [key, value]),
    );
    expect(headers).toMatchObject({
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    expect(headers["Permissions-Policy"]).toBe("camera=(), microphone=(self), geolocation=()");
  });
});

it("lets the browser keep the landing drawings, and no page", async () => {
  const rules = (await nextConfig.headers?.()) ?? [];
  const cached = rules.filter((rule) => rule.headers.some(({ key }) => key === "Cache-Control"));
  const isCached = (path: string) => cached.some((rule) => getPathMatch(rule.source)(path) !== false);
  for (const file of ["v2/d1440-day.webp", "v2/hero-day.webm", "v2/hero-phone-day.mp4"]) expect(isCached(`/landing/${file}`), file).toBe(true);
  for (const page of ["/", "/landing", "/landing/", "/landing/pricing", "/projects/a.webp"]) expect(isCached(page), page).toBe(false);
});
