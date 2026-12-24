import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { FilePreview, PdfView } from "./file-preview";

const fileId = "file" as Id<"files">;
const query = vi.hoisted(() => ({ url: "https://files.example/logo.png" as string | null | undefined }));

vi.mock("convex/react", () => ({ useQuery: () => query.url }));
vi.mock("@/features/projects/hooks/use-files", () => ({ useUpdateFile: () => vi.fn() }));
vi.mock("./file-editor", () => ({ FileEditor: () => null }));
vi.mock("./code-editor", () => ({ CodeEditor: () => null }));

test("a stored picture is shown in an img, never as inline SVG or HTML", () => {
  query.url = "https://files.example/logo.png";
  const html = renderToStaticMarkup(createElement(FilePreview, {
    sessions: new Map(),
    file: { _id: fileId, name: "logo.svg", storageId: "storage" },
  }));

  expect(html).toContain("<img");
  expect(html).toContain('crossorigin="anonymous"');
  expect(html).toContain('src="https://files.example/logo.png"');
  expect(html).toContain('alt="logo.svg"');
  expect(html).not.toContain("<svg");
});

test("a stored picture shows a loading line while its URL is still loading", () => {
  query.url = undefined;
  const html = renderToStaticMarkup(createElement(FilePreview, {
    sessions: new Map(),
    file: { _id: fileId, name: "logo.png", storageId: "storage" },
  }));

  expect(html).toContain("Loading…");
  expect(html).not.toContain("not displayed");
});

test("a text SVG can switch to source", () => {
  query.url = undefined;
  const html = renderToStaticMarkup(createElement(FilePreview, {
    sessions: new Map(),
    file: { _id: fileId, name: "icon.svg", content: "<svg xmlns='http://www.w3.org/2000/svg'></svg>" },
  }));

  expect(html).toContain("<img");
  expect(html).toContain("data:image/svg+xml");
  expect(html).not.toContain("crossorigin");
  expect(html).toContain("pointer-coarse:h-11");
  expect(html).toContain("Show source");
  expect(html).not.toContain("<svg");
});

test("a csv file is shown as a table with a way to open the raw text", () => {
  const html = renderToStaticMarkup(createElement(FilePreview, {
    sessions: new Map(),
    file: { _id: fileId, name: "people.csv", content: "name,city\nAda,London\n" },
  }));

  expect(html).toContain("<table");
  expect(html).toContain("Ada");
  expect(html).toContain("Show raw text");
});

test("a PDF is framed only where the page is not cross-origin isolated", () => {
  const render = (isolated: boolean) => renderToStaticMarkup(createElement(PdfView, {
    url: "https://files.example/a.pdf",
    name: "a.pdf",
    isolated,
  }));

  expect(render(false)).toContain("<iframe");
  expect(render(true)).not.toContain("<iframe");
  expect(render(true)).toContain("cannot show PDFs");
  expect(render(true)).toContain("Download a.pdf");
});
