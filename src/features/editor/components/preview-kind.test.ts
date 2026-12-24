import { describe, expect, it } from "vitest";

import { isHttpUrl, previewKind, tableDelimiter } from "./preview-kind";

describe("previewKind", () => {
  it("picks pictures, PDFs and tables by extension", () => {
    expect(previewKind("logo.PNG")).toBe("image");
    expect(previewKind("icon.svg")).toBe("image");
    expect(previewKind("notes.pdf")).toBe("pdf");
    expect(previewKind("data.csv")).toBe("table");
    expect(previewKind("data.tsv")).toBe("table");
  });

  it("leaves other files alone", () => {
    expect(previewKind("app.tsx")).toBeNull();
    expect(previewKind("song.mp3")).toBeNull();
    expect(previewKind("clip.mp4")).toBeNull();
    expect(previewKind("page.html")).toBeNull();
    expect(previewKind("readme.md")).toBeNull();
  });
});

describe("tableDelimiter", () => {
  it("uses a tab for tsv and a comma for csv", () => {
    expect(tableDelimiter("a.tsv")).toBe("\t");
    expect(tableDelimiter("a.csv")).toBe(",");
  });
});

describe("isHttpUrl", () => {
  it("accepts only http(s) storage links", () => {
    expect(isHttpUrl("https://files.example/a.png")).toBe(true);
    expect(isHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isHttpUrl("not a url")).toBe(false);
  });
});
