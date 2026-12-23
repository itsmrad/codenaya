import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import type { Doc } from "../../../../convex/_generated/dataModel";

// Read the client snapshot: the server one hides the notice until hydration.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => boolean) => snapshot(),
}));
vi.mock("@/features/integrations/components/project-integrations-context", () => ({
  useProjectIntegrations: () => ({ openIntegrations: vi.fn() }),
}));

import { ImportNotice } from "./import-notice";

const render = (project: Partial<Doc<"projects">>) =>
  renderToStaticMarkup(createElement(ImportNotice, {
    project: { _id: "p1", ...project } as Doc<"projects">,
    onAddVariables: () => {},
  }));

it("says why an import failed", () => {
  const html = render({ importStatus: "failed", importError: "Couldn&apos;t find it." });
  expect(html).toContain('role="alert"');
  expect(html).toContain("Import failed.");
  expect(html).toContain("find it.");
  expect(html).not.toContain("Add variables");
});

it("still says an import failed when there is no reason", () => {
  expect(render({ importStatus: "failed" })).toContain("Something went wrong. Please import the repository again.");
});

it("lists the files that were left out, with or without variables to add", () => {
  const html = render({
    importStatus: "completed",
    importInfo: { envVarNames: [], skippedFiles: ["data/big.json"], skippedCount: 3 },
  });
  expect(html).toContain("3 files were left out of the import.");
  expect(html).toContain("data/big.json");
  expect(html).toContain("and 2 more");
  expect(html).not.toContain("Add variables");
});

it("stays hidden when a completed import has nothing to report", () => {
  expect(render({ importStatus: "completed", importInfo: { envVarNames: [] } })).toBe("");
});
