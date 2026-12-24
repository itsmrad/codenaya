"use client";

import { Fragment, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

import { MarketingNavbar } from "@/components/marketing-navbar";
import { SmoothScrollProvider } from "@/components/smooth-scroll-provider";
import { LandingFooter } from "./footer";
import { LandingThemeScript, LandingThemeToggle, useLandingTheme } from "./landing-theme";

/**
 * The frame of the pages signed-out visitors see (landing, showcase, pricing,
 * docs): smooth scrolling, the announcement bar, the navbar with the landing
 * theme switch, one framed 1200px column for the content, and the footer.
 * A `hero` runs edge to edge above that column, under the navbar, and takes the
 * announcement bar's place; that page ends in a night picture, and its footer too.
 * `reading` is for the docs: the full width, the browser's own scrolling and no announcement bar.
 */
export const PublicShell = ({
  hero,
  reading = false,
  children,
}: {
  hero?: ReactNode;
  reading?: boolean;
  children: ReactNode;
}) => {
  const { theme, toggle } = useLandingTheme();
  const Scroll = reading ? Fragment : SmoothScrollProvider;

  return (
    <Scroll>
      {/* The landing theme, not the app's: the `light`/`dark` class resets the tokens.
        `overflow-x-clip`, not hidden, so the sticky navbar still sticks. */}
      <div
        suppressHydrationWarning
        className={`${theme} relative flex min-h-screen flex-col overflow-x-clip bg-background text-foreground`}
      >
        <LandingThemeScript />
        {!hero && !reading && (
          <Link
            href="/docs/own-key"
            className="group flex h-9 items-center justify-center gap-2 border-b border-border px-4 text-center text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            <span className="rounded bg-brand/15 px-1.5 py-0.5 text-xs text-brand-text">
              BYOK
            </span>
            <span className="truncate">
              Run the agent on your own OpenRouter, OpenAI, Anthropic or Groq key
            </span>
            <ArrowRight className="size-3 shrink-0 transition-transform group-hover:translate-x-0.5" />
          </Link>
        )}
        <MarketingNavbar
          overScene={!!hero}
          themeToggle={<LandingThemeToggle theme={theme} onToggle={toggle} />}
          menuClassName={theme}
        />
        {/* The grid: one framed column, sections stacked on shared borders. */}
        <main className="flex w-full flex-1 flex-col">
          {hero}
          {reading ? children : (
            <div className="mx-auto w-full max-w-[1200px] flex-1 border-x border-border">{children}</div>
          )}
        </main>
        <LandingFooter night={!!hero} />
      </div>
    </Scroll>
  );
};
