import { describe, expect, it } from "vitest";

import { keepBothName, textFromUploadBytes, uploadEntryName } from "./upload-names";

describe("uploadEntryName", () => {
  it("accepts a normal file name", () => {
    expect(uploadEntryName(" logo.png ")).toBe("logo.png");
  });

  it.each(["", ".", "..", "a/b", "a\\b", "foo\0bar"])("rejects %j", (name) => {
    expect(uploadEntryName(name)).toBeNull();
  });
});

describe("keepBothName", () => {
  it("adds a counter before the extension", () => {
    expect(keepBothName("logo.png", ["logo.png"])).toBe("logo (2).png");
    expect(keepBothName("logo.png", ["logo.png", "logo (2).png"])).toBe("logo (3).png");
  });
});

describe("textFromUploadBytes", () => {
  it("reads utf-8 text and rejects binary", () => {
    expect(textFromUploadBytes(new TextEncoder().encode("hello"))).toBe("hello");
    expect(textFromUploadBytes(new Uint8Array([0, 1, 2]))).toBeNull();
  });
});
