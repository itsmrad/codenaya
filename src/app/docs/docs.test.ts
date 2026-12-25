import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { MAX_CHECKPOINT_FILES, MAX_CHECKPOINTS_PER_PROJECT } from "../../../convex/checkpoints";
import { docsFile, docsHeadings, docsSearchIndex, readDocsSource } from "./_shell/content";
import { OLD_DOCS_HASHES } from "./_shell/old-hashes";
import { DOCS_PAGES, docsHref } from "./_shell/pages";
import { searchDocs } from "./_shell/search";

const SRC = join(__dirname, "../..");
const slugs = DOCS_PAGES.map(({ slug }) => slug);

/** Whether `/docs/slug#id` is a page in the list with that heading. */
const resolves = (href: string) => {
  const [path, id] = href.split("#");
  const page = DOCS_PAGES.find(({ slug }) => docsHref(slug) === path);
  return !!page && (!id || docsHeadings(readDocsSource(page.slug)).some((heading) => heading.id === id));
};

describe("docs page list", () => {
  it("shows each page's own text", () => {
    const texts = readFileSync(join(__dirname, "_shell/texts.ts"), "utf8");
    const files = new Map([...texts.matchAll(/^import (\w+) from "\.\.\/_pages\/(.+)";$/gm)].map(([, name, file]) => [name, file]));
    const shown = [...texts.matchAll(/^ {2}"?([\w-]*)"?: (\w+),$/gm)].map(([, slug, name]) => [slug, files.get(name)]);
    expect(shown).toEqual(slugs.map((slug) => [slug, docsFile(slug)]));
  });

  it("names every page file once, and no other", () => {
    expect(slugs.map(docsFile).sort()).toEqual(readdirSync(join(__dirname, "_pages")).sort());
  });

  it.each(slugs)("%s: has unique headings and links that lead somewhere", (slug) => {
    const source = readDocsSource(slug);
    const ids = docsHeadings(source).map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    // A value or a tag in a heading would not reach the contents list.
    expect(docsHeadings(source).filter(({ title }) => /[{}<>[\]*]/.test(title))).toEqual([]);

    const links = [...source.matchAll(/\]\((\/[^)]*)\)/g)].map(([, href]) => href);
    const broken = links.filter((href) =>
      href.startsWith("/docs")
        ? !resolves(href)
        : !["app", "app/(auth)"].some((dir) => existsSync(join(SRC, dir, href.split(/[?#]/)[0]))),
    );
    expect(broken).toEqual([]);
  });
});

it("states the checkpoint limits the backend enforces", () => {
  const text = readDocsSource("checkpoints");
  expect(text).toContain(`The last ${MAX_CHECKPOINTS_PER_PROJECT} checkpoints`);
  expect(text).toContain(`more than ${MAX_CHECKPOINT_FILES.toLocaleString("en-US")} files`);
});

describe("old links", () => {
  it("sends every section of the former one-page docs to a page that exists", () => {
    expect(Object.keys(OLD_DOCS_HASHES).sort()).toEqual([
      "accounts-and-data", "byok", "env-vars", "faq", "getting-started", "github", "instruction-files",
      "integrations", "moving-projects", "preview", "prompting", "shortcuts", "skills",
    ]);
    expect(Object.values(OLD_DOCS_HASHES).filter((href) => !resolves(href))).toEqual([]);
  });

  it("the app links to pages that exist", () => {
    const linked = readdirSync(SRC, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|(^|[\\/])docs[\\/]/.test(file))
      .flatMap((file) =>
        [...readFileSync(join(SRC, file), "utf8").matchAll(/["'`](\/docs(?:[/#][\w/#-]*)?)["'`]/g)].map(([, href]) => href),
      );
    expect(linked.length).toBeGreaterThan(5);
    expect(linked.filter((href) => !resolves(href))).toEqual([]);
  });
});

describe("docs search", () => {
  const entries = docsSearchIndex();

  it("finds a word from a page's body and points at its section", () => {
    const [first] = searchDocs(entries, "HttpOnly");
    expect(first).toMatchObject({ slug: "live-preview", id: "clear-saved-data" });
    expect(first.snippet).toContain("HttpOnly");
  });

  it("puts the page named like the query first", () => {
    const [first] = searchDocs(entries, "live preview");
    expect(first.slug).toBe("live-preview");
    expect(first.heading).toBeUndefined();
  });

  it("needs every word, and finds nothing for an empty query", () => {
    expect(searchDocs(entries, "preview xyzzy")).toEqual([]);
    expect(searchDocs(entries, "  ")).toEqual([]);
  });

  it("indexes text, not markup", () => {
    expect(entries.filter(({ text }) => /\*\*|<\/?\w|=>|from "/.test(text))).toEqual([]);
  });
});
