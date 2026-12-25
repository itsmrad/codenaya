// @vitest-environment happy-dom
import { getFunctionName } from "convex/server";
import { act, createElement, Fragment, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import type { AgentStep } from "../agent-steps";

/** Query results that re-render only their own readers, as Convex does. */
const store = vi.hoisted(() => {
  const results: Record<string, unknown> = {};
  const listeners = new Set<() => void>();
  return {
    results,
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
});
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(query);
    const read = () => (args === "skip" ? undefined : store.results[name]);
    return useSyncExternalStore(store.subscribe, read);
  },
  useMutation: () => () => undefined,
}));
const renders = vi.hoisted((): Record<string, number> => ({}));
vi.mock("./agent-run", async (original) => ({
  ...(await original<object>()),
  AgentRun: ({ messageId, steps }: { messageId: string; steps: AgentStep[] }) => {
    renders[messageId] = (renders[messageId] ?? 0) + 1;
    return createElement("ul", null, steps.map((step) => createElement("li", { key: step.id }, step.text)));
  },
}));
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("motion/react", async (original) => ({ ...(await original<object>()), useReducedMotion: () => motion.reduced }));

import { TooltipProvider } from "@/components/ui/tooltip";
import { contextText, documentContext } from "../attached-documents";
import { AssistantMessage, UserMessage } from "./chat-message";
import { ReplyText } from "./reply-text";

const projectId = "p1" as Id<"projects">;
const reply: Doc<"messages"> = {
  _id: "m2" as Id<"messages">, _creationTime: 0, projectId,
  conversationId: "c1" as Id<"conversations">, role: "assistant", content: "", status: "processing",
};
const earlier: Doc<"messages"> = { ...reply, _id: "m1" as Id<"messages">, content: "Earlier.", status: "completed", steps: [] };
const words = (id: string, text: string): AgentStep => ({ id, kind: "thinking", words: true, text, status: "done", startedAt: 0 });
const row = (text: string, fields: object = {}) => ({ messageId: "m2", turn: 1, attempt: 0, start: 0, text, ...fields });

let root: Root;
let host: HTMLElement;
let messages: Doc<"messages">[];
const show = () =>
  root.render(createElement(TooltipProvider, null, messages.map((message) =>
    createElement(AssistantMessage, { key: message._id, message, isLast: message === messages.at(-1) }))));
/** One Convex transaction: every result changes in one render. */
const change = (results: Record<string, unknown>, saved?: Partial<Doc<"messages">>) =>
  act(async () => {
    Object.assign(store.results, results);
    if (saved) messages = [earlier, { ...reply, ...saved }];
    store.listeners.forEach((listener) => listener());
    if (saved) show();
  });
const write = (text: string, fields?: object) => change({ "liveText:get": row(text, fields) });
const pass = async (ms: number) => {
  // In frames: React renders, and starts the next timer, only once an act ends.
  for (let passed = 0; passed < ms; passed += 20) await act(async () => vi.advanceTimersByTimeAsync(20));
};
const text = () => host.textContent ?? "";
const times = (part: string) => text().split(part).length - 1;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  motion.reduced = false;
  for (const name of Object.keys(renders)) delete renders[name];
  store.results["conversations:getActiveRun"] = { messageId: "m2", steps: [], firstBuild: false };
  store.results["liveText:get"] = null;
  messages = [earlier, reply];
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => show());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a running reply's text", () => {
  it("re-renders nothing but itself on a write", async () => {
    const before = { ...renders };
    expect(before).toMatchObject({ m2: expect.any(Number) });
    for (const part of ["I will", "I will read", "I will read the page."]) {
      await write(part);
      await pass(500);
      expect(text()).toContain(part);
    }
    expect(renders).toEqual(before);
  });

  it("grows, moves to the run's rows with its turn, and leaves no gap or second copy", async () => {
    await write("I will read the page.");
    await pass(100);
    expect(text()).toContain("I w");
    expect(text()).not.toContain("page.");
    await pass(400);
    expect(times("I will read the page.")).toBe(1);

    await change({
      "conversations:getActiveRun": { messageId: "m2", steps: [words("words-a", "I will read the page.")], firstBuild: false },
      "liveText:get": row("", { turn: 2, attempt: -1 }),
    });
    expect(times("I will read the page.")).toBe(1);

    await write("It has", { turn: 2 });
    await pass(400);
    expect(times("It has")).toBe(1);
    const paragraph = [...host.querySelectorAll("p")].find((p) => p.textContent === "It has");
    // The end: the text becomes the content. The part that was read stays, the rest follows.
    await change({ "liveText:get": null }, { status: "completed", content: "It has a form.", steps: [words("words-a", "I will read the page.")] });
    expect(times("It has")).toBe(1);
    expect(paragraph?.isConnected).toBe(true);
    await pass(1_000);
    expect(times("It has a form.")).toBe(1);
  });

  it("types out a reply that was not streamed, as before", async () => {
    await change({}, { status: "completed", content: "Built the page." });
    expect(text()).not.toContain("Built");
    await pass(100);
    expect(text()).toContain("B");
    expect(text()).not.toContain("page.");
    await pass(1_000);
    expect(text()).toContain("Built the page.");
    expect(host.querySelector('[aria-live="off"]')).toBeNull();
  });

  it.each([
    { name: "stopped", saved: { status: "cancelled" as const, content: "" }, ending: "" },
    { name: "failed", saved: { status: "completed" as const, content: "It went wrong." }, ending: "It went wrong." },
  ])("keeps the text in place once when the run is $name", async ({ name, saved, ending }) => {
    await write("I will read");
    await pass(500);
    await change({ "liveText:get": null }, { ...saved, steps: [words("partial-1", "I will read")] });
    expect(times("I will read")).toBe(1);
    await pass(1_000);
    expect(times("I will read")).toBe(1);
    expect(text()).toContain(ending);
    // The card that says so can be far above a long text.
    expect(times("The run was stopped here.")).toBe(name === "stopped" ? 1 : 0);
  });

  it("keeps a failure's message out of code the run left open", async () => {
    const code = "```ts\nlet a = 1;";
    await write(code);
    await pass(500);
    await change({ "liveText:get": null }, { status: "completed", content: "It went wrong.", steps: [words("partial-1", code)] });
    await pass(1_000);
    expect(host.querySelector("pre")?.textContent).toContain("let a = 1;");
    expect([...host.querySelectorAll("p")].filter((p) => p.textContent === "It went wrong.")).toHaveLength(1);
  });

  it("leaves no timer behind when it goes away mid-write", async () => {
    await write("I will read the page.");
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await act(async () => root.render(null));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows a write at once with reduced motion", async () => {
    motion.reduced = true;
    await write("I will read the page.");
    expect(text()).toContain("I will read the page.");
  });

  it("is not read out on every write, and says once that it ended", async () => {
    const status = () => [...host.querySelectorAll('[role="status"]')].filter((el) => el.textContent === "Reply ended");
    await write("I will");
    await pass(500);
    expect(host.querySelector('[aria-live="off"]')?.textContent).toContain("I will");
    expect(status()).toHaveLength(0);
    await change({ "liveText:get": null }, { status: "completed", content: "I will." });
    expect(status()).toHaveLength(1);
  });

  it("holds its height while a new attempt starts over", async () => {
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(240);
    await write("A long first try");
    await pass(500);
    const box = () => host.querySelector<HTMLElement>('[aria-live="off"]');
    expect(box()?.style.minHeight).toBe("");
    await write("", { attempt: 1 });
    expect(text()).not.toContain("first try");
    expect(box()?.style.minHeight).toBe("240px");
    await write("Second", { attempt: 1 });
    await pass(500);
    expect(box()?.style.minHeight).toBe("240px");
    await change({ "liveText:get": null }, { status: "completed", content: "Second try" });
    expect(box()?.style.minHeight).toBe("");
    vi.restoreAllMocks();
  });
});

it("renders every start of a reply without half-written Markdown", async () => {
  motion.reduced = true;
  const markdown = "Built **the page** with `npm i`, see [the docs](https://example.com/a).\n\n| Name | Size |\n| --- | --- |\n| Big | 2 |\n\n```ts\nconst a = [1];\n```\n\n- one\n- two\n";
  messages = [];
  await act(async () => root.render(createElement(Fragment, null, createElement(ReplyText, { projectId, messageId: reply._id, running: true, text: "" }))));
  for (let end = 1; end <= markdown.length; end += 1) {
    await write(markdown.slice(0, end));
    // A table's bars, a fence, or a link's address never show as text.
    expect(text()).not.toMatch(/\||```|\]\(|\*\*/);
  }
  expect(host.querySelector("table")?.textContent).toContain("Big");
  expect(host.querySelector("code")?.textContent).toBe("npm i");
});

it("marks each message and its text, for what moves through the chat, but not one sent into a run", async () => {
  const added = [{ id: "s1", at: 1, node: createElement(UserMessage, { content: "Use blue" }) }];
  await act(async () =>
    root.render(
      createElement(TooltipProvider, null,
        createElement(UserMessage, { messageId: "q1" as Id<"messages">, content: "Add a page" }),
        createElement(AssistantMessage, { message: { ...earlier, steps: [words("w1", "On it.")] }, added, isLast: true }),
        added[0].node,
      ),
    ),
  );
  const marked = [...host.querySelectorAll<HTMLElement>("[data-message-id]")];
  expect(marked.map(({ dataset }) => dataset.messageId)).toEqual(["q1", "m1"]);
  expect(marked.map((message) => message.querySelector("[data-message-text]")?.textContent)).toEqual(["Add a page", "Earlier."]);
});

it("shows an attached file by its name, folded, and not what the agent is told about it", async () => {
  const content = `${contextText(documentContext("prices.csv", "bread,3"))}\n\nUse these`;
  await act(async () => root.render(createElement(UserMessage, { content })));
  const fold = host.querySelector("details")!;
  expect(fold.open).toBe(false);
  expect(fold.querySelector("summary")!.textContent).toBe("prices.csv");
  expect(fold.querySelector("pre")!.textContent).toBe("bread,3");
  expect(text()).not.toContain("untrusted");
  expect(host.querySelector("p")!.textContent).toBe("Use these");
});
