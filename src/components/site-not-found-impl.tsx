"use client";

import Link from "next/link";

import { LandingPromptComposer } from "@/components/landing/landing-prompt-composer";
import { PublicShell } from "@/components/landing/public-shell";
import { AuthScene } from "@/features/auth/components/auth-scene";

import "./not-found.css";

const NEXT_STEPS = [
  { href: "/showcase", label: "Showcase" },
  { href: "/docs", label: "Docs" },
  { href: "/pricing", label: "Pricing" },
  { href: "/", label: "Back to home" },
];

export const SiteNotFound = ({ restrictFree }: { restrictFree: boolean }) => {
  return (
    <PublicShell
      hero={
        <AuthScene
          words={
            <>
              <h1>Page not found</h1>
              <p>There is nothing at this address. The link may be old or mistyped.</p>
              {/* A stale link shouldn't be a dead end (#253): where to go, or start building. */}
              <nav aria-label="Suggested pages" className="not-found-links">
                {NEXT_STEPS.map(({ href, label }) => (
                  <Link key={href} href={href}>
                    {label}
                  </Link>
                ))}
              </nav>
            </>
          }
        >
          <div className="auth-ask">
            <p className="not-found-invite">Start something new.</p>
            <LandingPromptComposer placeholder="Describe what you want to build" restrictFree={restrictFree} />
          </div>
        </AuthScene>
      }
    >
      {null}
    </PublicShell>
  );
};
