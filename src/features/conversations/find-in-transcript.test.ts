// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";

import { findInTranscript, MAX_MATCHES } from "./find-in-transcript";

const chat = (...messages: string[]) => {
  const root = document.createElement("div");
  root.innerHTML = messages.map((html) => `<div data-message-text>${html}</div>`).join("<p>Edited page.tsx</p>");
  return root;
};
const found = (root: HTMLElement, query: string) => findInTranscript(root, query).map(String);

describe("findInTranscript", () => {
  it("finds every place, whatever the case, from the top", () => {
    expect(found(chat("<p>Add a Page</p>", "<p>The page is a page.</p>"), "page")).toEqual(["Page", "page", "page"]);
  });

  it("matches across bold text and code", () => {
    const [match] = findInTranscript(chat("<p>Run <strong>npm</strong> <code>install</code> now</p>"), "run npm install n");
    expect(match.toString()).toBe("Run npm install n");
    expect(match.startContainer.textContent).toBe("Run ");
    expect(match.endContainer.textContent).toBe(" now");
  });

  it("matches over a line break, but not from one paragraph or line of code into the next", () => {
    expect(found(chat("<p>the start\npage</p>"), "start page")).toHaveLength(1);
    expect(found(chat("<p>start</p><p>page</p>"), "startpage")).toEqual([]);
    expect(found(chat("<ul><li>start</li><li>page</li></ul>"), "start page")).toEqual([]);
    expect(found(chat("<pre><code><span><i>start</i></span><span><i>page</i></span></code></pre>"), "startpage")).toEqual([]);
  });

  it("leaves out what is no message text", () => {
    expect(found(chat("<p>Hi</p><button>Copy page</button><p class='sr-only'>page</p><div hidden>page</div>"), "page")).toEqual([]);
    expect(found(chat("<p>Hi</p>", "<p>there</p>"), "Edited")).toEqual([]);
  });

  it("takes signs as they are, and nothing for an empty search", () => {
    expect(found(chat("<p>a.b(c) axb [x] $1 - / {y}</p>"), "a.b(c)")).toEqual(["a.b(c)"]);
    for (const sign of ["[x]", "$1", "-", "/", "{y}", "\\"]) expect(() => found(chat("<p>x</p>"), sign)).not.toThrow();
    expect(found(chat("<p>a b</p>"), "  ")).toEqual([]);
  });

  it("marks the right place after a letter that gets longer in lower case", () => {
    expect(found(chat("<p>İİİ page</p>"), "page")).toEqual(["page"]);
  });

  it("stops at the most", () => {
    expect(found(chat(`<p>${"a".repeat(MAX_MATCHES + 5)}</p>`), "a")).toHaveLength(MAX_MATCHES);
  });
});
