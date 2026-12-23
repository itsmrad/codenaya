import type { ReactNode } from "react";

import { PublicShell } from "@/components/landing/public-shell";
import { CONTACT_EMAIL, CONTACT_X_URL } from "@/lib/site";
import { cn } from "@/lib/utils";

/** Body text styles shared by the public text pages (legal, docs). */
export const PROSE_CLASS_NAME =
  "flex flex-col gap-8 text-sm md:text-base leading-relaxed text-muted-foreground [&_h2]:mb-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-foreground [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1 [&_a]:text-foreground [&_a]:underline [&_a]:underline-offset-4";

type LegalPageProps = {
  title: string;
  lastUpdated: string;
  children: ReactNode;
};

/** Shared shell for the public legal pages (/terms, /privacy, /refunds). */
export const LegalPage = ({ title, lastUpdated, children }: LegalPageProps) => {
  return (
    <PublicShell>
      <div className="mx-auto w-full max-w-3xl px-6 py-10 md:px-8 md:py-16">
        <h1 className="text-3xl md:text-4xl font-medium tracking-[-0.03em] text-foreground">
          {title}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">Last updated {lastUpdated}</p>
        <div className={cn("mt-10", PROSE_CLASS_NAME)}>
          {children}
        </div>
      </div>
    </PublicShell>
  );
};

/** For requests that must come by email: refunds, account deletion, data copies. */
export const LegalEmail = () => <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

/** For general questions. */
export const LegalContact = () => (
  <>
    <LegalEmail /> or{" "}
    <a href={CONTACT_X_URL} target="_blank" rel="noopener noreferrer">
      @anupamio on X
    </a>
  </>
);
