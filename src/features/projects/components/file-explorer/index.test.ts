import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import type { Id } from "../../../../../convex/_generated/dataModel";
import { FileExplorer } from "./index";

vi.mock("../../hooks/use-projects", () => ({
  useProject: () => ({ name: "Project" }),
}));
vi.mock("../../hooks/use-files", () => ({
  useFolderContents: () => [],
  useCreateFile: () => vi.fn(),
  useCreateFolder: () => vi.fn(),
}));
vi.mock("@/features/editor/hooks/use-editor", () => ({
  useEditor: () => ({ openFile: vi.fn() }),
}));
vi.mock("./tree", () => ({ Tree: () => null }));

it("keeps all explorer header actions visible without hover", () => {
  const html = renderToStaticMarkup(
    createElement(FileExplorer, { projectId: "project" as Id<"projects">, upload: async () => {} }),
  );
  const actions = html.match(/<div data-explorer-actions="true" class="([^"]*)">([\s\S]*?)<\/div>/);

  expect(actions?.[1]).toContain("[@media(hover:none)]:absolute");
  // Upload shrinks at rest only where a pointer can hover, and never leaves the accessibility tree.
  expect(actions?.[2]).toContain("[@media(hover:hover)]:w-px");
  expect(actions?.[2]).not.toMatch(/[ :"]hidden[ "]/);
  for (const label of ["Upload files", "Create file", "Create folder", "Collapse all"]) {
    expect(actions?.[2]).toContain(`aria-label="${label}"`);
  }
});
