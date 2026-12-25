// @vitest-environment happy-dom
import { act, createElement, createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Conversation, ConversationContent, type ConversationProps } from "@/components/ai-elements/conversation";

import type { ChatMessage } from "../hooks/use-conversations";
import { shouldEscapeCancelRun } from "../run-cancel";
import { useChatStore } from "../store/use-chat-store";
import { TranscriptTools } from "./transcript-tools";

let root: Root;
let host: HTMLElement;
const panelRef = createRef<HTMLDivElement>();

const LongRequest = () => {
  const [open, setOpen] = useState(false);
  return createElement("div", null,
    createElement("div", { "data-message-text": true }, "A long request about a page"),
    createElement("button", { "aria-expanded": open, onClick: () => setOpen(!open) }, "Show more"),
  );
};
const render = (reply: string, messages = [{ _id: "m1", role: "user" }] as ChatMessage[]) =>
  act(async () =>
    root.render(
      createElement("div", { ref: panelRef },
        createElement(Conversation, { initial: "instant", resize: "instant" } as ConversationProps,
          createElement(ConversationContent, null,
            createElement(LongRequest),
            createElement("div", { "data-message-text": true }, createElement("p", null, reply)),
            createElement("details", { "data-message-text": true }, createElement("summary", null, "prices.csv"), createElement("pre", null, "bread")),
          ),
          createElement(TranscriptTools, { conversationId: null, messages, panelRef }),
        ),
        createElement("textarea"),
      ),
    ),
  );

const press = async (target: Element, key: string, options: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
  await act(async () => void target.dispatchEvent(event));
  return event;
};
const box = () => host.querySelector("textarea")!;
const input = () => host.querySelector<HTMLInputElement>("[role=search] input");
const count = () => host.querySelector("[role=search] [role=status]")!.textContent;
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input()!, text);
    input()!.dispatchEvent(new Event("input", { bubbles: true }));
  });
const open = async () => {
  box().focus();
  return press(box(), "f", { ctrlKey: true });
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await render("The page is a page.");
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("opens with Ctrl+F in the chat, and leaves the browser's own search alone elsewhere", async () => {
  const outside = document.body.appendChild(document.createElement("input"));
  outside.focus();
  expect((await press(outside, "f", { ctrlKey: true })).defaultPrevented).toBe(false);
  expect(input()).toBeNull();
  outside.remove();

  expect((await open()).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(input());
});

it("lets a button elsewhere open it while the chat has messages", async () => {
  await act(async () => useChatStore.getState().openFind!());
  expect(document.activeElement).toBe(input());
  await render("The page is a page.", []);
  expect(useChatStore.getState().openFind).toBeNull();
});

it("counts the places and goes round them with Enter, Shift+Enter and the buttons", async () => {
  await open();
  await type("page");
  expect(count()).toBe("1 of 3");
  await press(input()!, "Enter");
  expect(count()).toBe("2 of 3");
  await press(input()!, "Enter", { shiftKey: true });
  await press(input()!, "Enter", { shiftKey: true });
  expect(count()).toBe("3 of 3");
  await act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent === "Next match")!.click());
  expect(count()).toBe("1 of 3");
  // Another letter stays at the match shown, when it still is one.
  await press(input()!, "Enter");
  await type("pag");
  expect(count()).toBe("2 of 3");
  await type("nothing like it");
  expect(count()).toBe("No matches");
});

it("closes with Escape, which doesn't count toward stopping the run, and gives the focus back", async () => {
  await open();
  const event = await press(input()!, "Escape");
  expect(input()).toBeNull();
  expect(shouldEscapeCancelRun(event)).toBe(false);
  expect(document.activeElement).toBe(box());
});

it("keeps up with a reply that is still being written", async () => {
  await open();
  await type("page");
  await render("The page is a page, on a page.");
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 400))));
  expect(count()).toBe("1 of 4");
});

it("opens a long request when the match is in the part cut off", async () => {
  vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 300, 10, 20));
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 194));
  await open();
  await type("long");
  expect(host.querySelector("[aria-expanded]")!.getAttribute("aria-expanded")).toBe("true");
});

it("opens an attached file when the match is in it", async () => {
  await open();
  await type("brea");
  expect(host.querySelector("details")!.open).toBe(true);
});
