import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  checkPublicHtml,
  PUBLIC_HTML_PAGES,
  visibleH1Text,
} from "./check-public-html.mjs";

describe("visibleH1Text", () => {
  it("reads h1 text that sits in the document, including nested tags", () => {
    const html = `<html><body><h1>Start free. <span>Bring your own key</span></h1></body></html>`;
    expect(visibleH1Text(html)).toBe("Start free. Bring your own key");
  });

  it("ignores an h1 that only appears inside a script", () => {
    const html = `<html><body><script>self.__next_f.push([1,"<h1>Start free.</h1>"])</script></body></html>`;
    expect(visibleH1Text(html)).toBe("");
  });

  it("ignores an h1 inside a hidden div, even after nested divs close", () => {
    const html = `<body><div>Loading</div><div hidden id="S:3"><div><div>Nav</div></div><h1>Start free.</h1></div></body>`;
    expect(visibleH1Text(html)).toBe("");
  });

  it("ignores an h1 inside a later hidden div", () => {
    const html = `<body><div hidden id="S:0"><div>Late</div></div><div hidden id="S:1"><h1>Start free.</h1></div></body>`;
    expect(visibleH1Text(html)).toBe("");
  });

  it("reads an h1 that follows a hidden div", () => {
    const html = `<body><div hidden id="S:0"><div>Late</div></div><h1 class="hidden-none">Start free.</h1></body>`;
    expect(visibleH1Text(html)).toBe("Start free.");
  });
});

describe("checkPublicHtml", () => {
  it("fails when a public page has no visible h1", () => {
    const dir = mkdtempSync(join(tmpdir(), "public-html-"));
    for (const page of PUBLIC_HTML_PAGES) {
      writeFileSync(
        join(dir, page.file),
        `<html><body><script>"<h1>Hidden</h1>"</script></body></html>`,
      );
    }
    expect(checkPublicHtml(dir)).toEqual(
      PUBLIC_HTML_PAGES.map((page) => `${page.route}: no <h1> text visible without JS`),
    );
  });

  it("passes when every listed page has h1 text in the body", () => {
    const dir = mkdtempSync(join(tmpdir(), "public-html-"));
    for (const page of PUBLIC_HTML_PAGES) {
      writeFileSync(join(dir, page.file), `<html><body><h1>${page.route}</h1></body></html>`);
    }
    expect(checkPublicHtml(dir)).toEqual([]);
  });
});
