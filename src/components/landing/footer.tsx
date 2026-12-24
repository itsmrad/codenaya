"use client";

import { Suspense } from "react";
import Link from "next/link";

import { GITHUB_REPO_URL, REPORT_ISSUE_URL } from "@/lib/site";
import { cn } from "@/lib/utils";
import { CodenayaLogo } from "@/components/codenaya-logo";

type FooterLink = { label: string; href: string };

// Only pages that exist are listed, so the footer never has dead links.
const FOOTER_COLUMNS: { title: string; links: FooterLink[] }[] = [
  {
    title: "Product",
    links: [
      { label: "Showcase", href: "/showcase" },
      { label: "Pricing", href: "/pricing" },
      { label: "Docs", href: "/docs" },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "GitHub", href: GITHUB_REPO_URL },
      { label: "Changelog", href: `${GITHUB_REPO_URL}/releases` },
      { label: "Report an issue", href: REPORT_ISSUE_URL },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Terms", href: "/terms" },
      { label: "Privacy", href: "/privacy" },
      { label: "Refunds", href: "/refunds" },
    ],
  },
];

const linkClassName =
  "rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-transparent";

// Cache Components treats `new Date()` in a Client Component as request-time.
const CopyrightYear = () => new Date().getFullYear();

const FooterLinkItem = ({ label, href }: FooterLink) =>
  href.startsWith("/") ? (
    <Link href={href} className={linkClassName}>
      {label}
    </Link>
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClassName}>
      {label}
    </a>
  );

/** The footer. `night` sets it in the ink the landing page's last drawing ends in, on that page's edge. */
export const LandingFooter = ({ night = false }: { night?: boolean }) => (
  <footer
    className={cn(
      "w-full px-[18px] pb-8 text-foreground",
      night ? "dark bg-[#050a18] pt-8 md:px-[clamp(18px,3.6vw,62px)]" : "-mt-px border-t border-border pt-14 md:px-8",
    )}
  >
    <div className={cn("mx-auto", !night && "max-w-[1136px]")}>
      <div className="flex flex-wrap justify-between gap-x-10 gap-y-12">
        <div>
          <Link href="/" className={cn(linkClassName, "flex items-center gap-2.5 hover:no-underline")}>
            <CodenayaLogo size={26} decorative />
            <span className="text-[21px] font-semibold tracking-[-0.02em]">codenaya</span>
          </Link>
          <p className="mt-3 text-base text-muted-foreground">Build apps from your browser with an AI agent.</p>
        </div>
        <nav
          aria-label="Footer"
          className={cn(
            "grid w-full gap-x-16 gap-y-9 text-base min-[700px]:w-auto min-[700px]:grid-cols-[repeat(3,auto)] lg:gap-x-24",
            night && "close-nav",
          )}
        >
          {FOOTER_COLUMNS.map((column) => (
            <div key={column.title}>
              <h2 className="text-muted-foreground">{column.title}</h2>
              <ul className="mt-3 flex flex-wrap gap-x-7 gap-y-2.5 font-medium min-[700px]:flex-col">
                {column.links.map((link) => (
                  <li key={link.label}>
                    <FooterLinkItem {...link} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <p className="mt-14 text-[15px] text-muted-foreground">
        ©{" "}
        <Suspense fallback={null}>
          <CopyrightYear />
        </Suspense>{" "}
        Codenaya
      </p>
    </div>
  </footer>
);
