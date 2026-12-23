import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SectionHeader } from "./section-header";

const html = (props: Partial<Parameters<typeof SectionHeader>[0]>) =>
  renderToStaticMarkup(createElement(SectionHeader, { label: "Docs", title: "Docs", ...props }));

describe("SectionHeader before hydration", () => {
  it("shows a page title and any header marked still", () => {
    expect(html({ as: "h1" })).not.toContain("opacity:0");
    expect(html({ still: true })).not.toContain("opacity:0");
  });

  it("keeps the fade for sections further down", () => {
    expect(html({})).toContain("opacity:0");
  });
});
