import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/sign-up" }));

import { PENDING_START_MAX_AGE } from "@/lib/pending-intent";
import { PendingStartNote, PROMPT_PREVIEW_LENGTH, previewPrompt } from "./pending-start-note";

describe("PendingStartNote (#252)", () => {
  const html = renderToStaticMarkup(createElement(PendingStartNote));

  /** Runs the page's inline script against a storage holding `value`; returns what it wrote. */
  const earlyWords = (value: string, savedAt = Date.now()) => {
    const written: { textContent: string }[] = [];
    const box = { dataset: {} as Record<string, string>, querySelector: () => ({ append: (...nodes: typeof written) => written.push(...nodes) }) };
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === "codenaya:pendingPrompt" ? JSON.stringify({ value, savedAt }) : null),
    });
    vi.stubGlobal("document", {
      currentScript: { parentElement: box },
      createElement: () => ({ dataset: {}, textContent: "" }),
    });
    // Indirect eval, so the script sees only globals, as it does in the page.
    (0, eval)(/<script>([\s\S]*)<\/script>/.exec(html)![1]);
    vi.unstubAllGlobals();
    return written.map((node) => node.textContent);
  };

  it("renders our own line on the server", () => {
    expect(html).toContain("One sentence is enough to start");
  });

  it("writes a saved prompt before the app's code runs, cut like the rendered one", () => {
    expect(earlyWords("A habit tracker")).toEqual(["A habit tracker", "It starts building right after you sign up."]);
    const long = "word ".repeat(60);
    expect(earlyWords(long)[0]).toBe(previewPrompt(long.trim()));
  });

  it("leaves an expired prompt alone", () => {
    expect(earlyWords("An abandoned app", Date.now() - PENDING_START_MAX_AGE - 1)).toEqual([]);
  });

  it("shows short prompts whole and cuts long ones without splitting an emoji", () => {
    expect(previewPrompt("A habit tracker")).toBe("A habit tracker");
    const long = `${"a".repeat(PROMPT_PREVIEW_LENGTH - 1)}😀 and more`;
    expect(previewPrompt(long)).toBe(`${"a".repeat(PROMPT_PREVIEW_LENGTH - 1)}😀…`);
  });
});
