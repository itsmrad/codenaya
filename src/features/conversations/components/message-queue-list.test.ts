// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { contextText, documentContext } from "../attached-documents";
import type { QueuedMessage } from "../hooks/use-message-queue";
import { MessageQueueList } from "./message-queue-list";

const update = vi.hoisted(() => vi.fn());
vi.mock("../hooks/use-message-queue", () => ({ sendQueuedNow: vi.fn(), useQueueActions: () => ({ update }) }));

const attached = [
  contextText(documentContext("notes.md", "# Notes\n```ts\nconst a = 1;\n```\n")),
  contextText(documentContext("prices.csv", "bread,3")),
].join("\n\n");
const message = { _id: "q1", content: `${attached}\n\nUse them`, imageCount: 0, elementCount: 0 } as QueuedMessage;
const onLostEdit = vi.fn();

let root: Root;
let host: HTMLElement;
const show = (queue: QueuedMessage[], adding?: string) =>
  act(async () =>
    root.render(createElement(MessageQueueList, {
      conversationId: "c1" as Id<"conversations">, queue, adding, running: true, elsewhere: false, importing: false, byBot: false,
      onStopBot: async () => {}, onLostEdit, onDone: () => {},
    })));
const click = (label: string) =>
  act(async () => [...host.querySelectorAll("button")].find((button) => (button.getAttribute("aria-label") ?? button.textContent) === label)!.click());
const type = (text: string) =>
  act(async () => {
    const box = host.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  update.mockReset().mockResolvedValue(null);
  onLostEdit.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("shows a waiting message's files by name, and one on its way too", async () => {
  await show([message, { ...message, _id: "q2" as QueuedMessage["_id"], content: "> Quote\nOnly words" }], `${attached}\n\nMore`);
  expect([...host.querySelectorAll("li")].map(({ textContent }) => textContent)).toEqual([
    expect.stringContaining("notes.md, prices.csvUse them"),
    expect.stringContaining("> Quote\nOnly words"),
    "notes.md, prices.csvMore",
  ]);
  expect(host.innerHTML).not.toContain("untrusted");
});

it("saves edited words with the files as they were", async () => {
  await show([message]);
  await click("Edit queued message");
  expect(host.querySelector("textarea")!.value).toBe("Use them");
  await click("Save");
  expect(update).toHaveBeenLastCalledWith({ id: "q1", content: message.content });
  await click("Edit queued message");
  await type("Use the first");
  await click("Save");
  expect(update).toHaveBeenLastCalledWith({ id: "q1", content: `${attached}\n\nUse the first` });
  expect(onLostEdit).not.toHaveBeenCalled();
});

it("hands on an unsaved edit with its files when the message starts meanwhile", async () => {
  await show([message]);
  await click("Edit queued message");
  await type("Use the first");
  await show([], "x");
  expect(onLostEdit).toHaveBeenCalledExactlyOnceWith(`${attached}\n\nUse the first`, false);
});
