import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { GITHUB_REPO_URL } from "@/lib/site";

import { docsFile, docsHeadings, readDocsSource } from "./content";
import { OldLinks } from "./old-links";
import { docsHref, docsPage } from "./pages";
import { DOCS_TEXTS } from "./texts";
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
        <source media="(width < 40rem)" srcSet={`/landing/v2/phone-${hour}.webp`} />
        {/* A plain img: re-encoding would blur the drawing's dots. Lazy, so the hidden hour is not fetched. */}
        <img src={`/landing/v2/t1024-${hour}.webp`} alt="" loading="lazy" fetchPriority="high" />
      </picture>
    ))}
    <h1>Docs</h1>
    <p>{description}</p>
  </header>
);

/** One page: the header, its text from `_pages`, and what comes before and after. */
export const DocsPage = ({ slug }: { slug: string }) => {
  const page = docsPage(slug);
  const headings = docsHeadings(readDocsSource(slug));
  const Text = DOCS_TEXTS[slug];

  return (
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
        <div className="docs-prose">
          <Text />
        </div>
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
          <a href={`${GITHUB_REPO_URL}/edit/main/src/app/docs/_pages/${docsFile(slug)}`} target="_blank" rel="noopener noreferrer">
            Edit this page on GitHub
          </a>
        </footer>
      </article>
      <Toc headings={headings} />
    </>
  );
};
