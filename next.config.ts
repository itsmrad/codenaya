import createMDX from "@next/mdx";
import { withSentryConfig } from "@sentry/nextjs";
import type { NextConfig } from "next";

import { expoPhoneEnabled } from "./src/features/conversations/inngest/expo-starter";
import { preRegisteredOAuthProviderIds } from "./src/features/integrations/catalog";
import { pinnedPagesEnabled } from "./src/features/pinned-pages/pinned-pages";

const nextConfig: NextConfig = {
  // Enable Next.js 16 Partial Prerendering and Cache Components
  cacheComponents: true,
  allowedDevOrigins: ['10.5.0.2', '192.168.1.34'],
  poweredByHeader: false,
  // Provider ids only (never credentials), so the UI can hide OAuth for a
  // provider whose pre-registered client is not configured (#539).
  env: {
    CODENAYA_PREREGISTERED_OAUTH_PROVIDERS: preRegisteredOAuthProviderIds(process.env),
    // So the template list can leave out Expo's card while Expo is off (#345).
    SHOW_EXPO_TEMPLATE: String(process.env.EXPO_ENABLED === "true"),
    SHOW_PINNED_PAGES: String(pinnedPagesEnabled()),
    SHOW_EXPO_PHONE: String(expoPhoneEnabled()),
  },
  // Stop `next dev` upserting its agent-rules block into AGENTS.md (#81).
  agentRules: false,
  // Instant template sources are read at request time (#362).
  outputFileTracingIncludes: {
    "/api/projects/create-with-prompt": ["./templates/**/*"],
    // Each docs page reads its own headings, and search reads them all.
    "/docs/**": ["./src/app/docs/_pages/*.mdx"],
  },
  async headers() {
    return [
      {
        // Nothing frames this app; it only frames others (the preview iframe).
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            // The composer records dictation (#301); nothing else gets the mic.
            value: "camera=(), microphone=(self), geolocation=()",
          },
        ],
      },
      {
        // The landing page's drawings and their loops. The pattern names the files, so it never
        // reaches the /landing route: what `/` answers depends on who is asking.
        // No version in the names: a repeat visitor can see a changed drawing one visit late.
        source: "/landing/:file(.+\\.(?:webp|webm|mp4))",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      {
        // Apply only when explicitly requesting webcontainer via query param
        source: "/projects/:path*",
        has: [
          {
            type: "query",
            key: "engine",
            value: "webcontainer",
          }
        ],
        headers: [
          {
            key: "Cross-Origin-Embedder-Policy",
            value: "require-corp",
          },
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin",
          },
        ],
      },
    ];
  },
};

// Named, not imported: Turbopack only takes plugin options it can serialise.
const withMDX = createMDX({ options: { remarkPlugins: ["remark-gfm"] } });

export default withSentryConfig(withMDX(nextConfig), {
  // For all available options, see:
  // https://www.npmjs.com/package/@sentry/webpack-plugin#options

  // `org` comes from SENTRY_ORG, or from the org-scoped SENTRY_AUTH_TOKEN.
  project: process.env.SENTRY_PROJECT ?? "codenaya",

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // For all available options, see:
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // Route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
  // This can increase your server load as well as your hosting bill.
  // Note: Check that the configured route will not match with your Next.js middleware, otherwise reporting of client-
  // side errors will fail.
  tunnelRoute: "/monitoring",

  webpack: {
    // Enables automatic instrumentation of Vercel Cron Monitors. (Does not yet work with App Router route handlers.)
    // See the following for more information:
    // https://docs.sentry.io/product/crons/
    // https://vercel.com/docs/cron-jobs
    automaticVercelMonitors: true,

    // Tree-shaking options for reducing bundle size
    treeshake: {
      // Automatically tree-shake Sentry logger statements to reduce bundle size
      removeDebugLogging: true,
    },
  }
});
