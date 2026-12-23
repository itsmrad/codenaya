import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  checkPublicHtml,
  h1TextOutsideScripts,
  PUBLIC_HTML_PAGES,
} from "./check-public-html.mjs";

describe("h1TextOutsideScripts", () => {
  it("reads h1 text that sits in the document, including nested tags", () => {
    const html = `<html><body><h1>Start free. <span>Bring your own key</span></h1></body></html>`;
    expect(h1TextOutsideScripts(html)).toBe("Start free. Bring your own key");
  });

  it("ignores an h1 that only appears inside a script", () => {
    const html = `<html><body><script>self.__next_f.push([1,"<h1>Start free.</h1>"])</script></body></html>`;
    expect(h1TextOutsideScripts(html)).toBe("");
  });
});

describe("checkPublicHtml", () => {
  it("fails when a public page has no h1 outside scripts", () => {
    const dir = mkdtempSync(join(tmpdir(), "public-html-"));
    for (const page of PUBLIC_HTML_PAGES) {
      writeFileSync(
        join(dir, page.file),
        `<html><body><script>"<h1>Hidden</h1>"</script></body></html>`,
      );
    }
    expect(checkPublicHtml(dir)).toEqual(
      PUBLIC_HTML_PAGES.map((page) => `${page.route}: no <h1> text outside <script>`),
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
