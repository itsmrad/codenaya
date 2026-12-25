// @vitest-environment happy-dom
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { selectedAnswerText } from "../selected-answer";
import { EMPTY_DRAFT, readChatDraft, updateChatDraft } from "../store/chat-drafts";
import { QuoteSelection } from "./quote-selection";

const toast = vi.hoisted(() => ({ warning: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const KEY = "codenaya:test-draft";
let root: Root;
let host: HTMLElement;
const panelRef = createRef<HTMLDivElement>();

const render = (html: string) =>
  act(async () =>
    root.render(
      createElement("div", { ref: panelRef },
        createElement("div", { id: "chat", dangerouslySetInnerHTML: { __html: html } }),
        createElement("textarea", { name: "message" }),
        createElement(QuoteSelection, { panelRef, draftKey: KEY }),
      ),
    ),
  );
/** From `from` to `to`, each a text in the chat, both included. */
const select = (from: string, to = from) => {
  const place = (text: string) => {
    const walker = document.createTreeWalker(host.querySelector("#chat")!, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (node.data.includes(text)) return { node, at: node.data.indexOf(text) };
    }
    throw new Error(`No "${text}"`);
  };
  const start = place(from);
  const end = place(to);
  const range = document.createRange();
  range.setStart(start.node, start.at);
  range.setEnd(end.node, end.at + to.length);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  return selectedAnswerText(panelRef.current!, selection);
};
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 260))));
const quoteButton = () => [...document.querySelectorAll("button")].find((button) => button.textContent === "Quote");
const offer = async (from: string, to?: string) => {
  select(from, to);
  document.dispatchEvent(new Event("selectionchange"));
  await settle();
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  updateChatDraft(KEY, EMPTY_DRAFT);
  document.getSelection()!.removeAllRanges();
  vi.unstubAllGlobals();
  toast.warning.mockClear();
});

describe("selectedAnswerText", () => {
  it("takes the selected part, a line for each paragraph and list item", async () => {
    await render("<div class='chat-prose'><p>One <b>bold</b>\nword</p>\n<ul><li>first</li>\n<li>second one</li></ul></div>");
    expect(select("bold")).toBe("bold");
    expect(select("One", "second")).toBe("One bold word\nfirst\nsecond");
  });

  it("keeps the lines and the indent of code, without its header and buttons", async () => {
    await render(
      "<div class='chat-prose'><p>Use</p><div><div data-streamdown='code-block-header'>ts</div><button>Copy</button>" +
        "<pre><code><span><i>if (a) {</i></span><span><i>  go();</i></span></code></pre></div><p>end</p></div>",
    );
    expect(select("Use", "end")).toBe("Use\nif (a) {\n  go();\nend");
  });

  it("puts a table's rows on lines, with room between the cells", async () => {
    await render(
      "<div class='chat-prose'><table><tbody><tr><td>Plan</td><td><b>Price</b></td></tr><tr><td>Free</td><td>0</td></tr></tbody></table></div>",
    );
    expect(select("Plan", "0")).toBe("Plan Price\nFree 0");
  });

  it("ends with the answer it begins in", async () => {
    await render("<div class='chat-prose'><p>The answer</p></div><p>Restore</p><div class='chat-prose'><p>Next</p></div>");
    expect(select("answer", "Next")).toBe("answer");
  });

  it("takes nothing outside an answer", async () => {
    await render("<p>My own request</p><div class='chat-prose'><p>The answer</p></div>");
    expect(select("own")).toBeNull();
    expect(select("own", "answer")).toBeNull();
  });
});

describe("QuoteSelection", () => {
  it("puts the quote after what is typed, and the cursor in the box", async () => {
    await render("<div class='chat-prose'><p>The page is blue.</p></div>");
    updateChatDraft(KEY, { text: "About this:" });
    await offer("page is blue");
    await act(async () => quoteButton()!.click());
    await settle();
    expect(readChatDraft(KEY).text).toBe("About this:\n> page is blue\n");
    expect(document.activeElement).toBe(host.querySelector("textarea"));
    expect(quoteButton()).toBeUndefined();
  });

  it("offers nothing while the pointer is still down", async () => {
    await render("<div class='chat-prose'><p>The page is blue.</p></div>");
    document.dispatchEvent(new Event("pointerdown"));
    await offer("page");
    expect(quoteButton()).toBeUndefined();
    document.dispatchEvent(new Event("pointerup"));
    await settle();
    expect(quoteButton()).toBeDefined();
  });

  it("doesn't quote a key", async () => {
    // Made up, and in two parts, so no scanner takes it for a real one.
    const key = `ghp_${"a1B2".repeat(9)}`;
    await render(`<div class='chat-prose'><p>Your key is ${key}</p></div>`);
    await offer(key);
    await act(async () => quoteButton()!.click());
    expect(readChatDraft(KEY).text).toBe("");
    expect(toast.warning).toHaveBeenCalled();
  });
});
