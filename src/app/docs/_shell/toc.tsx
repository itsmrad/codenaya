"use client";

import { useEffect, useState } from "react";

import type { DocsHeading } from "./content";

const TocLinks = ({ headings, active }: { headings: DocsHeading[]; active?: string }) => (
  <ul className="docs-toc-links">
    {headings.map(({ id, title, level }) => (
      <li key={id} data-level={level}>
        <a href={`#${id}`} aria-current={active === id ? "location" : undefined}>
          {title}
        </a>
      </li>
    ))}
  </ul>
);

/** Where there is no room for a column of its own: folded, above the text. */
export const TocFolded = ({ headings }: { headings: DocsHeading[] }) => (
  <details className="docs-toc-folded">
    <summary>On this page</summary>
    <TocLinks headings={headings} />
  </details>
);

/** A heading is being read once it has passed under the navbar. */
const READING_LINE = 140;

export const Toc = ({ headings }: { headings: DocsHeading[] }) => {
  const [active, setActive] = useState(headings[0]?.id);

  useEffect(() => {
    const update = () => {
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const passed = headings.filter(({ id }) => {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        return top !== undefined && top < (atEnd ? window.innerHeight : READING_LINE);
      });
      setActive((passed.at(-1) ?? headings[0])?.id);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [headings]);

  return (
    <nav aria-label="On this page" className="docs-toc">
      <h2>On this page</h2>
      <TocLinks headings={headings} active={active} />
    </nav>
  );
};
