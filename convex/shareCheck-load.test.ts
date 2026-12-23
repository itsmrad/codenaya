// @vitest-environment edge-runtime
import { expect, test, vi } from "vitest";

test("share queries load first in a fresh module registry", async () => {
  vi.resetModules();
  const queries = await import("./shareCheck");
  expect(queries.remixPaused).toBeDefined();
  expect(queries.filesToScan).toBeDefined();
});
