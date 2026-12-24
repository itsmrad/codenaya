import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { FilePreview } from "./file-preview";

const fileId = "file" as Id<"files">;
const projectId = "project" as Id<"projects">;

vi.mock("@/features/projects/hooks/use-files", () => ({
  useFilesWithContent: () => [{ _id: fileId, storageUrl: "https://files.example/logo.png" }],
  useUpdateFile: () => vi.fn(),
}));
vi.mock("./file-editor", () => ({ FileEditor: () => null }));
vi.mock("./code-editor", () => ({ CodeEditor: () => null }));

test("a stored picture is shown in an img, never as inline SVG or HTML", () => {
  const html = renderToStaticMarkup(createElement(FilePreview, {
    projectId,
    sessions: new Map(),
    file: { _id: fileId, name: "logo.svg", storageId: "storage" },
  }));

  expect(html).toContain("<img");
  expect(html).toContain('src="https://files.example/logo.png"');
  expect(html).toContain('alt="logo.svg"');
  expect(html).not.toContain("<svg");
  expect(html).not.toContain("dangerouslySetInnerHTML");
});

test("a csv file is shown as a table with a way to open the raw text", () => {
  const html = renderToStaticMarkup(createElement(FilePreview, {
    projectId,
    sessions: new Map(),
    file: { _id: fileId, name: "people.csv", content: "name,city\nAda,London\n" },
  }));

  expect(html).toContain("<table");
  expect(html).toContain("Ada");
  expect(html).toContain("London");
  expect(html).toContain("Show raw text");
});
