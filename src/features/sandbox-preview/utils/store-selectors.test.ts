import { describe, expect, it } from "vitest";

import { VITE_REACT_STARTER } from "@/features/conversations/inngest/vite-starter";

import { unstableSelectors } from "./store-selectors";

/** A reading list app: its store, and a file that uses it. */
const STORE = {
  path: "src/lib/shelf.ts",
  content: `import { create } from "zustand";
import { persist } from "zustand/middleware";
export const useShelf = create<Shelf>()(persist((set) => ({ books: {}, add: (book) => set((state) => ({ books: [...state.books, book] })) }), { name: "shelf" }));`,
};
const found = (content: string, ...more: { path: string; content: string }[]) => unstableSelectors([STORE, { path: "src/page.tsx", content }, ...more]);

describe("unstableSelectors", () => {
  it("passes the starter", () => expect(unstableSelectors([...VITE_REACT_STARTER])).toEqual([]));

  it("says where it is and what to write instead", () => {
    const [line, ...others] = found("\n\nconst books = useShelf((state) => state.books[list] ?? []);");
    expect(others).toEqual([]);
    expect(line).toMatch(/^src\/page\.tsx, near line 3: the selector in useShelf\(…\) makes a new list or object on every call/);
    expect(line).toContain("useShallow");
  });

  it.each([
    "useShelf((s) => s.books[`${list}:a`] || {})",
    "useShelf((s) => s.books ?? ([] as Book[]))",
    "useShelf(s => s.books.filter((book) => book.read))",
    "useShelf((s) => s.books?.map((book) => book.title))",
    "useShelf((s) => (s.books ?? []).slice(0, 3))",
    "useShelf((s) => Object.values(s.books))",
    "useShelf((s) => ({ books: s.books, add: s.add }))",
    "useShelf((s) => [s.books, s.add])",
    "useShelf((s: Shelf) => (list ? s.books[list] : []))",
    "useShelf((s) => { return s.books.filter(Boolean); })",
    "useShelf(({ books }) =>\n  books.toSorted(byTitle),\n)",
  ])("finds %s", (code) => expect(found(code)).toHaveLength(1));

  it.each([
    "useShelf(useShallow((s) => s.books.filter((book) => book.read)))",
    "const books = useShelf((s) => s.books) ?? [];",
    "useShelf((s) => s.books).filter((book) => book.read)",
    "useShelf((s) => s.books.filter((book) => book.read).length)",
    "useShelf((s) => s.books.filter(Boolean).length > 0 ? 'some' : 'none')",
    "useShelf((s) => s.books.find((book) => book.tags.filter(Boolean)))",
    "useShelf((s) => s.books.map((book) => book.id).join())",
    "useShelf((s) => s.books[list] ?? NONE)",
    "useShelf((s) => s.books?.[0]?.title ?? '')",
    "useShelf((s) => s.add)",
    "useShelf.setState((s) => ({ books: [] }))",
    "<ul>{books.map((book) => <li key={book.id}>{book.title}</li>)}</ul>",
    "// useShelf((s) => s.books ?? [])",
  ])("leaves %s alone", (code) => expect(found(code)).toEqual([]));

  it("leaves other hooks alone, and zustand before version 5, which remembers the value", () => {
    const code = "useList((s) => s.books ?? [])";
    expect(found(code)).toEqual([]);
    const manifest = (version: string) => ({ path: "package.json", content: `{ "dependencies": { "zustand": "${version}" } }` });
    expect(found("useShelf((s) => s.books ?? [])", manifest("^4.5.0"))).toEqual([]);
    expect(found("useShelf((s) => s.books ?? [])", manifest("^5.0.9"))).toHaveLength(1);
  });

  it("stays quick on a large file", () => {
    for (const piece of ["const a = useShelf((s) => s.books[id].x);\n", "useShelf((s) => s.a", "useShelf(", "("]) {
      const started = performance.now();
      found(piece.repeat(Math.ceil(50_000 / piece.length)));
      expect(performance.now() - started).toBeLessThan(500);
    }
  });
});
