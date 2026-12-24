import { describe, expect, it } from "vitest";

import {
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_FILES,
  MAX_UPLOAD_TEXT_BYTES,
  uploadTooLargeMessage,
  uploadTooManyMessage,
} from "./upload-limits";

describe("upload limits", () => {
  it("caps a drop at 10 MB a file and 50 files, with the import text cap", () => {
    expect(MAX_UPLOAD_FILE_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_UPLOAD_FILES).toBe(50);
    expect(MAX_UPLOAD_TEXT_BYTES).toBe(900 * 1024);
    expect(uploadTooLargeMessage()).toMatch(/10 MB/);
    expect(uploadTooManyMessage()).toMatch(/50/);
  });
});
