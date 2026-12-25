import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Special_Gothic } from "next/font/google";
import { Suspense } from "react";
import { Analytics } from "@vercel/analytics/next";

import { Toaster } from "@/components/ui/sonner";
import { ConnectionNotice } from "@/components/connection-notice";
import { Providers } from "@/components/providers";
import { billingRolloutEnabled } from "@/features/billing/server/dodo-config";
import { ShortcutsDialog } from "@/components/shortcuts-dialog";
import { SetupQuestionsDialog } from "@/features/conversations/components/setup-questions-dialog";
import { CommandPaletteGate } from "@/features/projects/components/command-palette-gate";
import { NeedsYouGate } from "@/features/integrations/components/needs-you-gate";
import { AuthLoadingView } from "@/features/auth/components/auth-loading-view";

import "allotment/dist/style.css";
import "./globals.css";

// Next has no metrics for this family, so the size-matched fallback face lives in globals.css.
const specialGothic = Special_Gothic({
  variable: "--font-special-gothic",
  subsets: ["latin"],
  adjustFontFallback: false,
  fallback: ["Special Gothic Fallback", "system-ui", "sans-serif"],
});

// Not preloaded: its four files would hold up the stylesheet, and with it the first paint of every page.
const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  preload: false,
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

// Reuse IBM Plex Mono as the Nerd-font-backed monospace for the editor.
// This gives theme.ts's var(--font-nerd-mono) a real font to resolve to.
const nerdMono = IBM_Plex_Mono({
  variable: "--font-nerd-mono",
  preload: false,
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const title = "Codenaya — AI-Powered Browser IDE";
const description = "Bring your own key on any plan and choose your AI model. Import from GitHub, preview live, then export or download a ZIP. BYOK runs use no credits.";

// Absolute base for Open Graph / Twitter image URLs.
const appUrl =
  process.env.NEXT_PUBLIC_APP_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "http://localhost:3000");

const ogImage = {
  url: "/og.png",
  width: 1200,
  height: 630,
  alt: "Codenaya — Build with AI. Ship from your browser.",
};

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title,
  description,
  applicationName: "Codenaya",
  // No title or description below: each page's own fill the link preview.
  openGraph: {
    type: "website",
    siteName: "Codenaya",
    images: [ogImage],
  },
  twitter: {
    card: "summary_large_image",
    images: [ogImage],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfcfd" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const app = (
    <Providers>
      {/* The entry sits in each header, in document order. */}
      <NeedsYouGate />
      {children}
      <Toaster />
      <ConnectionNotice />
      <ShortcutsDialog />
      {/* Reads the pathname, unknown while prerendering dynamic routes. A boundary around
          the pages would hide their HTML until JS runs, so keep it to this dialog. */}
      <Suspense fallback={null}>
        <SetupQuestionsDialog />
      </Suspense>
      {/* Read at build on static pages, which keeps them static; the send routes read it per request. */}
      <CommandPaletteGate restrictFree={billingRolloutEnabled()} />
    </Providers>
  );

  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${specialGothic.variable} ${plexMono.variable} ${nerdMono.variable} font-sans antialiased`}
      >
        {/* Entrance animations start at opacity 0 in the HTML; without JS nothing would fade them in. */}
        <noscript>
          <style>{`[style*="opacity:0;"],[style$="opacity:0"]{opacity:1!important}`}</style>
        </noscript>
        {/* Clerk's keyless mode (dev without a publishable key) reads route segments
            in ClerkProvider, which Cache Components requires under <Suspense>. */}
        {process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ? (
          app
        ) : (
          <Suspense fallback={<AuthLoadingView />}>{app}</Suspense>
        )}
        {/* Outside production it loads a cross-origin debug script that the
            webcontainer COEP blocks, flaking console-error checks. */}
        {process.env.NODE_ENV === "production" && <Analytics />}
      </body>
    </html>
  );
}
