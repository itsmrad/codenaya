export type DocsPage = { slug: string; title: string; description: string };

/**
 * Every docs page in reading order. It feeds the sidebar, previous and next, search, the page
 * headers and the metadata. `slug` is the folder under src/app/docs that holds its page.mdx.
 */
export const DOCS_GROUPS: { title: string; pages: DocsPage[] }[] = [
  {
    title: "Get started",
    pages: [
      { slug: "", title: "Overview", description: "How to build, preview and ship apps with Codenaya." },
      {
        slug: "quickstart",
        title: "Quickstart",
        description: "Go from a sentence to a running app, change it, and take the code with you.",
      },
    ],
  },
  {
    title: "Workspace",
    pages: [
      {
        slug: "live-preview",
        title: "Live preview",
        description: "Run your app next to the chat, test it at phone and tablet sizes, and fix what breaks.",
      },
    ],
  },
];

export const DOCS_PAGES = DOCS_GROUPS.flatMap(({ title: group, pages }) =>
  pages.map((page) => ({ ...page, group })),
);

export const docsHref = (slug: string) => (slug ? `/docs/${slug}` : "/docs");

export const docsPage = (slug: string) => {
  const index = DOCS_PAGES.findIndex((page) => page.slug === slug);
  if (index === -1) throw new Error(`Docs page "${slug}" is not in the page list`);
  return { ...DOCS_PAGES[index], previous: DOCS_PAGES[index - 1], next: DOCS_PAGES[index + 1] };
};
