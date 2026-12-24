import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/sign-up" }));

import { PendingStartNote, PROMPT_PREVIEW_LENGTH, previewPrompt } from "./pending-start-note";

describe("PendingStartNote (#252)", () => {
  it("renders our own line on the server, marked to give way to a saved prompt before the first paint", () => {
    const html = renderToStaticMarkup(createElement(PendingStartNote));
    expect(html).toContain("One sentence is enough to start");
    expect(html).toContain('data-server=""');
    expect(html).toContain("codenaya:pendingPrompt");
    expect(html).toContain("codenaya:pendingTemplate");
  });

  it("shows short prompts whole and cuts long ones without splitting an emoji", () => {
    expect(previewPrompt("A habit tracker")).toBe("A habit tracker");
    const long = `${"a".repeat(PROMPT_PREVIEW_LENGTH - 1)}😀 and more`;
    expect(previewPrompt(long)).toBe(`${"a".repeat(PROMPT_PREVIEW_LENGTH - 1)}😀…`);
  });
});
