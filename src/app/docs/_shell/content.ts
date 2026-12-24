import { readFileSync } from "node:fs";
import { join } from "node:path";

import { DOCS_PAGES } from "./pages";

export type DocsHeading = { id: string; title: string; level: 2 | 3 };

export const slugify = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const docsFile = (slug: string) => `${slug || "overview"}.mdx`;

export const readDocsSource = (slug: string) =>
  readFileSync(join(process.cwd(), "src/app/docs/_pages", docsFile(slug)), "utf8").replace(/\r\n/g, "\n");

const FENCE = /^```[^\n]*\n([\s\S]*?)^```$/gm;

/** The `##` and `###` headings, for "On this page". Headings are plain text or `code`, nothing else. */
export const docsHeadings = (source: string): DocsHeading[] =>
  [...source.replace(FENCE, "").matchAll(/^(##|###) (.+)$/gm)].map(([, marks, text]) => {
    const title = text.replaceAll("`", "").trim();
    return { id: slugify(title), title, level: marks.length as 2 | 3 };
  });

/** One searchable piece: the text under a heading, or a page's opening when `heading` is missing. */
export type DocsSearchEntry = { slug: string; page: string; heading?: string; id?: string; text: string };

const plainText = (mdx: string) =>
  mdx
    .replace(FENCE, "$1")
    .replace(/^(import|export|<DataTable) .*$/gm, "")
    // A value from the code: its place stays visible in a search result.
    .replace(/\{[^}]*\}/g, "…")
    .replace(/<Keys combo="([^"]+)" \/>/g, (_, combo: string) => combo.replace("mod", "Ctrl").replaceAll("+", " "))
    .replace(/<\/?[A-Za-z][^>]*>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*(\||[-*]|\d+\.|#+)\s?/gm, " ")
    .replace(/[*`|]|---+/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Every page's text by section. Built once, into /docs/search.json. */
export const docsSearchIndex = (): DocsSearchEntry[] =>
  DOCS_PAGES.flatMap(({ slug, title, description }) => {
    const [opening, ...sections] = readDocsSource(slug).split(/^(?=###? )/m);
    return [
      { slug, page: title, text: `${description} ${plainText(opening)}` },
      ...sections.map((section) => {
        const [first, ...rest] = section.split("\n");
        const heading = first.replace(/^#+ /, "").replaceAll("`", "").trim();
        return { slug, page: title, heading, id: slugify(heading), text: plainText(rest.join("\n")) };
      }),
    ];
  });
