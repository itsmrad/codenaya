import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { GITHUB_REPO_URL } from "@/lib/site";

import { docsHeadings, readDocsSource } from "./content";
import { OldLinks } from "./old-links";
import { docsHref, docsPage } from "./pages";
import { Toc, TocFolded } from "./toc";

export const docsMetadata = (slug: string): Metadata => {
  const { title, description } = docsPage(slug);
  return { title: slug ? `${title} — Codenaya docs` : "Docs — Codenaya", description, alternates: { canonical: docsHref(slug) } };
};

/** The overview's title stands in the landing page's sky. */
const OverviewHeader = ({ description }: { description: string }) => (
  <header className="docs-sky">
    {(["day", "night"] as const).map((hour) => (
      <picture key={hour} className={hour === "day" ? "dark:hidden" : "hidden dark:block"}>
        <source media="(width < 40rem)" srcSet={`/landing/phone-${hour}.webp`} />
        {/* A plain img: re-encoding would blur the drawing's dots. Lazy, so the hidden hour is not fetched. */}
        <img src={`/landing/t1024-${hour}.webp`} alt="" loading="lazy" fetchPriority="high" />
      </picture>
    ))}
    <h1>Docs</h1>
    <p>{description}</p>
  </header>
);

/** What an MDX page exports as its default: the header, its own text, and what comes before and after. */
export const docsLayout = (slug: string) => {
  const page = docsPage(slug);
  const headings = docsHeadings(readDocsSource(slug));

  const DocsPage = ({ children }: { children: ReactNode }) => (
    <>
      <article className="docs-article">
        {slug ? (
          <header className="docs-header">
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbLink asChild>
                    <Link href="/docs">Docs</Link>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator />
                <BreadcrumbItem>{page.group}</BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
            <h1>{page.title}</h1>
            <p>{page.description}</p>
          </header>
        ) : (
          <>
            <OldLinks />
            <OverviewHeader description={page.description} />
          </>
        )}
        <TocFolded headings={headings} />
        <div className="docs-prose">{children}</div>
        <footer className="docs-footer">
          <nav aria-label="Previous and next page">
            {page.previous && (
              <Link href={docsHref(page.previous.slug)} rel="prev">
                <span>
                  <ArrowLeft aria-hidden /> Previous
                </span>
                {page.previous.title}
              </Link>
            )}
            {page.next && (
              <Link href={docsHref(page.next.slug)} rel="next">
                <span>
                  Next <ArrowRight aria-hidden />
                </span>
                {page.next.title}
              </Link>
            )}
          </nav>
          <a href={`${GITHUB_REPO_URL}/edit/main/src/app${docsHref(slug)}/page.mdx`} target="_blank" rel="noopener noreferrer">
            Edit this page on GitHub
          </a>
        </footer>
      </article>
      <Toc headings={headings} />
    </>
  );
  return DocsPage;
};
