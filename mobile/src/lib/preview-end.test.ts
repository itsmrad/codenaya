import { describe, expect, it } from "vitest";

import { previewEnd } from "./preview-end";

describe("previewEnd", () => {
  it("says the preview is over when the server no longer has it", () => {
    expect(previewEnd(404, { code: "sandbox_gone", error: "Sandbox not found" })).toContain("no longer running");
  });

  it("gives the server's reason when changed env values stopped it", () => {
    expect(previewEnd(409, { code: "env_changed", error: "Values changed." })).toBe("Values changed.");
  });

  it("ignores answers that say nothing about the preview", () => {
    expect(previewEnd(404, null)).toBeUndefined();
    expect(previewEnd(409, { code: "other" })).toBeUndefined();
    expect(previewEnd(500, { error: "boom" })).toBeUndefined();
    expect(previewEnd(200, {})).toBeUndefined();
  });
});
