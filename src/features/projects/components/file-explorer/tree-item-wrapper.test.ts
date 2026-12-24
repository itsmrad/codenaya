import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import type { Doc, Id } from "../../../../../convex/_generated/dataModel";
import { TreeItemWrapper } from "./tree-item-wrapper";

vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }));
vi.mock("./focus", () => ({
  entryFocusKey: () => "entry",
  useExplorerFocusTarget: () => ({ current: null }),
}));

const file = {
  _id: "file" as Id<"files">,
  _creationTime: 0,
  projectId: "project" as Id<"projects">,
  name: "readme.md",
  type: "file",
  updatedAt: 0,
} as Doc<"files">;

test("touch users get a named more button for the file menu", () => {
  const html = renderToStaticMarkup(
    createElement(TreeItemWrapper, { item: file, level: 0, children: file.name }),
  );

  expect(html).toContain('aria-label="Actions for readme.md"');
  expect(html).toContain("pointer-coarse:grid");
  expect(html).toContain("pointer-coarse:h-11");
});
