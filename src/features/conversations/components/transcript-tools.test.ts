// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Conversation, ConversationContent, type ConversationProps } from "@/components/ai-elements/conversation";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { ChatMessage } from "../hooks/use-conversations";
import { useChatStore } from "../store/use-chat-store";
import { TranscriptTools } from "./transcript-tools";

const info = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { info } }));

/**
 * The real auto-scroll over a made-up layout: a 400 px high view on messages of
 * the heights below, 22 px of padding at each end. The test DOM has no layout.
 */
let view = 400;
const PADDING = 22;
let heights: [id: string, role: "user" | "assistant", height: number][];
const total = () => heights.reduce((sum, [, , height]) => sum + height, 2 * PADDING);
const topOf = (id: string) =>
  heights.slice(0, heights.findIndex(([other]) => other === id)).reduce((sum, [, , height]) => sum + height, PADDING);

let root: Root;
let host: HTMLElement;
let scrollTop: number;
type Resized = (entries: { contentRect: { height: number } }[]) => void;
/** Of the messages, and of the box they scroll in. */
let resized: Resized;
let boxResized: Resized;

const scroller = () => host.querySelector<HTMLElement>("[role=log] > div")!;
const button = (label: string) => [...host.querySelectorAll("button")].find((element) => (element.getAttribute("aria-label") ?? element.textContent) === label);
const press = (label: string) => act(async () => button(label)!.click());
const status = () => host.querySelector("[role=status]")!.textContent;
/** Lets the scroll events, the timers after them and the animation frames run. */
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 60))));
/** Where a request is, measured from the top of the view. */
const inView = (id: string) => topOf(id) - scrollTop;

const render = (conversationId = "c1", loaded = true) =>
  act(async () => {
    const messages = heights.map(([_id, role]) => ({ _id, role })) as ChatMessage[];
    root.render(
      createElement(
        Conversation,
        // At once instead of over half a second.
        { initial: "instant", resize: "instant" } as ConversationProps,
        createElement(
          ConversationContent,
          null,
          messages.map(({ _id }) => createElement("div", { key: _id, "data-message-id": _id })),
        ),
        createElement(TranscriptTools, {
          key: conversationId,
          conversationId: conversationId as Id<"conversations">,
          messages: loaded ? messages : undefined,
          panelRef: { current: host },
        }),
      ),
    );
  });

const moveTo = (top: number) => {
  const next = Math.max(0, Math.min(Math.round(top), total() - view));
  if (next === scrollTop) return;
  scrollTop = next;
  setTimeout(() => scroller()?.dispatchEvent(new Event("scroll")), 0);
};

/** A run changes the last message's height, as a browser reports it. */
const resizeLast = async (height: number) => {
  heights = heights.with(-1, [heights.at(-1)![0], heights.at(-1)![1], height]);
  // The browser keeps the position inside the shorter content.
  moveTo(scrollTop);
  await act(async () => resized([{ contentRect: { height: total() } }]));
  await settle();
};

/** The transcript empties while another chat loads. */
const emptied = async () => {
  moveTo(scrollTop);
  await act(async () => resized([{ contentRect: { height: total() } }]));
  await settle();
};

/** The reader scrolls with the wheel. */
const wheelTo = async (top: number) => {
  scroller().dispatchEvent(new WheelEvent("wheel", { deltaY: top - scrollTop, bubbles: true }));
  moveTo(top);
  await settle();
};

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // The test DOM runs its frames back to back.
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 16));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: Resized) {}
      observe(element: Element) {
        if (element === scroller()) boxResized = this.callback;
        else resized = this.callback;
      }
      unobserve() {}
      disconnect() {}
    },
  );
  heights = [
    ["q1", "user", 50],
    ["a1", "assistant", 900],
    ["q2", "user", 50],
    ["a2", "assistant", 900],
    ["q3", "user", 50],
    ["a3", "assistant", 200],
  ];
  view = 400;
  scrollTop = 0;
  host = document.body.appendChild(document.createElement("div"));
  const isScroller = (element: Element) => element.parentElement?.getAttribute("role") === "log" && element === scroller();
  vi.spyOn(HTMLElement.prototype, "scrollTop", "get").mockImplementation(function (this: HTMLElement) {
    return isScroller(this) ? scrollTop : 0;
  });
  vi.spyOn(HTMLElement.prototype, "scrollTop", "set").mockImplementation(function (this: HTMLElement, top: number) {
    if (isScroller(this)) moveTo(top);
  });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => total());
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => view);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const id = this.dataset.messageId;
    return new DOMRect(0, id ? topOf(id) - scrollTop : 0, 300, 0);
  });
  root = createRoot(host);
  await render();
  await act(async () => resized([{ contentRect: { height: total() } }]));
  await settle();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const atEnd = () => total() - view - scrollTop <= 1;
/** The buttons glide there. */
const reachEnd = async () => {
  for (let tries = 0; tries < 50 && !atEnd(); tries += 1) await settle();
  await settle();
  expect(atEnd()).toBe(true);
};

describe("opening a message found in the search", () => {
  const pick = (conversationId: string, messageId: string) =>
    act(async () => useChatStore.getState().setJumpTarget({
      conversationId: conversationId as Id<"conversations">, messageId: messageId as Id<"messages">,
    }));
  beforeEach(() => info.mockClear());
  afterEach(() => useChatStore.setState({ jumpTarget: null }));

  it("goes to it in the open chat, and stays there while a run writes on", async () => {
    await pick("c1", "a1");
    await settle();
    expect(inView("a1")).toBe(PADDING);
    expect(useChatStore.getState().jumpTarget).toBeNull();
    await resizeLast(900);
    expect(inView("a1")).toBe(PADDING);
  });

  it("lets go when the reader goes to the end", async () => {
    await pick("c1", "a1");
    await settle();
    await press("Scroll to bottom");
    await reachEnd();
  });

  it("waits for another chat and its messages", async () => {
    await pick("c2", "a1");
    await render("c2", false);
    await settle();
    expect(atEnd()).toBe(true);
    await render("c2");
    await settle();
    expect(inView("a1")).toBe(PADDING);
  });

  it("says so when it is too far back, and doesn't move", async () => {
    await pick("c1", "gone");
    await settle();
    expect(info).toHaveBeenCalledOnce();
    expect(atEnd()).toBe(true);
  });
});

describe("jumping between requests", () => {
  it("goes to the one above and the one below, and says which", async () => {
    expect(atEnd()).toBe(true);
    // The last request is in view already, so the one above it is next.
    await press("Previous request");
    await settle();
    expect(inView("q2")).toBe(PADDING);
    expect(status()).toBe("Request 2 of 3");

    await press("Previous request");
    await settle();
    expect(inView("q1")).toBe(PADDING);
    expect(button("Previous request")!.getAttribute("aria-disabled")).toBe("true");

    await press("Next request");
    await settle();
    expect(inView("q2")).toBe(PADDING);
    await press("Next request");
    await settle();
    expect(status()).toBe("Request 3 of 3");
    expect(atEnd()).toBe(true);
    expect(button("Next request")!.getAttribute("aria-disabled")).toBe("true");
  });

  it("goes from inside a reply to the request it answers", async () => {
    await wheelTo(topOf("a2") + 300);
    await press("Previous request");
    expect(inView("q2")).toBe(PADDING);
  });

  it("goes to the end after the last request", async () => {
    await resizeLast(2000);
    await wheelTo(topOf("a3") + 300);
    await press("Next request");
    expect(status()).toBe("End of the chat");
    await reachEnd();
  });

  it("goes to the start when the first request isn't loaded", async () => {
    heights = [["a0", "assistant", 500], ...heights];
    await render();
    await wheelTo(300);
    await press("Previous request");
    expect(scrollTop).toBe(0);
    expect(status()).toBe("Start of the chat");
  });

  it("offers nothing in a chat that fits", async () => {
    await act(async () => root.unmount());
    heights = [["q1", "user", 50], ["a1", "assistant", 50], ["q2", "user", 50]];
    scrollTop = 0;
    root = createRoot(host);
    await render();
    await settle();
    expect(button("Previous request")).toBeUndefined();
  });
});

describe("the chat's box changes its height", () => {
  /** The browser keeps the position inside the content, then reports the sizes. */
  const resizeBox = async (height: number) => {
    view = height;
    moveTo(scrollTop);
    await act(async () => boxResized([{ contentRect: { height } }]));
    await settle();
  };

  it("stays at the end, as when a phone's keyboard closes", async () => {
    expect(atEnd()).toBe(true);
    await resizeBox(600);
    await resizeLast(1200);
    expect(atEnd()).toBe(true);
  });

  it("leaves a reader who scrolled up where they are", async () => {
    await wheelTo(300);
    await resizeBox(600);
    await resizeLast(1200);
    expect(scrollTop).toBe(300);
  });
});

describe("a jump during a run", () => {
  it("stays while the reply grows", async () => {
    await press("Previous request");
    for (const height of [300, 600, 1200]) await resizeLast(height);
    expect(inView("q2")).toBe(PADDING);
  });

  it("stays near the end too, when the reply gets shorter before it grows on", async () => {
    await press("Previous request");
    await press("Next request");
    await settle();
    expect(atEnd()).toBe(true);
    await resizeLast(180);
    const before = scrollTop;
    for (const height of [300, 600, 1200]) await resizeLast(height);
    expect(scrollTop).toBe(before);
  });

  it("lets the chat follow again once the reader scrolls to the end", async () => {
    await press("Previous request");
    await resizeLast(600);
    await wheelTo(total() - view);
    await resizeLast(1200);
    expect(atEnd()).toBe(true);
  });

  it("lets the chat follow again after Scroll to bottom, also when the reply gets shorter first", async () => {
    await press("Previous request");
    await resizeLast(600);
    await press("Scroll to bottom");
    await reachEnd();
    await resizeLast(580);
    await resizeLast(1200);
    expect(atEnd()).toBe(true);
  });

  it("holds nothing in the chat opened next", async () => {
    await press("Previous request");
    heights = [];
    await render("c2");
    await emptied();
    heights = [["p1", "user", 50], ["r1", "assistant", 900], ["p2", "user", 50], ["r2", "assistant", 300]];
    await render("c2");
    await act(async () => resized([{ contentRect: { height: total() } }]));
    await settle();
    expect(atEnd()).toBe(true);
  });
});
