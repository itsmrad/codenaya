// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { ChatMemory, MemoryDivider } from "./chat-memory";

const chat = vi.hoisted(() => ({
  messages: undefined as undefined | { _creationTime: number; role: string; content: string; status?: string }[],
  contextStartsAt: undefined as number | undefined,
  setFreshStart: vi.fn(),
}));
vi.mock("../hooks/use-conversations", () => ({
  useMessages: () => chat.messages,
  useConversation: () => ({ contextStartsAt: chat.contextStartsAt }),
}));
vi.mock("convex/react", async (original) => ({ ...(await original<object>()), useMutation: () => chat.setFreshStart }));
const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const conversationId = "c1" as Id<"conversations">;
const turns = (count: number) =>
  Array.from({ length: count }, (_, i) => [
    { _creationTime: i * 2 + 1, role: "user", content: `Request ${i}` },
    { _creationTime: i * 2 + 2, role: "assistant", content: "Done.", status: "completed" },
  ]).flat();

let root: Root;
let host: HTMLElement;
const show = () => act(async () => root.render(createElement(ChatMemory, { conversationId })));
const showLine = (disabled = false) => act(async () => root.render(createElement(MemoryDivider, { conversationId, disabled })));
const button = (name: string) => [...document.querySelectorAll("button")].find(({ textContent }) => textContent === name)!;
const click = (name: string) => act(async () => button(name).click());
const popover = () => document.querySelector<HTMLElement>('[aria-label="The agent\'s memory"]');

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  chat.messages = turns(6);
  chat.contextStartsAt = undefined;
  chat.setFreshStart.mockReset().mockResolvedValue(null);
  toast.error.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("shows nothing for an empty chat or one still loading", async () => {
  for (const messages of [[], undefined]) {
    chat.messages = messages;
    await show();
    expect(host.textContent).toBe("");
  }
});

it("shows nothing while the agent knows every request", async () => {
  await show();
  expect(host.innerHTML).toBe("");
});

it("says what is known in full and in short, and clears it", async () => {
  // Cleared after the first request and its reply.
  chat.contextStartsAt = 2.001;
  await show();
  await click("Remembers 5 of 6 requests");
  expect(popover()!.textContent).toContain("4 read in full");
  expect(popover()!.textContent).toContain("1 older");
  expect(popover()!.textContent).toContain("1 no longer known");
  await click("Clear the agent's memory");
  expect(chat.setFreshStart).toHaveBeenCalledExactlyOnceWith({ id: conversationId, fresh: true });
  expect(popover()).toBeNull();
});

it("has nothing left to clear after that", async () => {
  chat.contextStartsAt = 12.001;
  await show();
  await click("Remembers 0 of 6 requests");
  expect(button("Clear the agent's memory").disabled).toBe(true);
});

it("can't be cleared during a run", async () => {
  chat.messages = [...turns(2), { _creationTime: 9, role: "assistant", content: "", status: "processing" }];
  chat.contextStartsAt = 2.001;
  await show();
  await click("Remembers 1 of 2 requests");
  expect(button("Clear the agent's memory").disabled).toBe(true);
  expect(popover()!.textContent).toContain("once the run has ended");
});

it("stays open and says so when it couldn't be cleared", async () => {
  chat.setFreshStart.mockRejectedValue(new Error("offline"));
  chat.contextStartsAt = 2.001;
  await show();
  await click("Remembers 5 of 6 requests");
  await click("Clear the agent's memory");
  expect(toast.error).toHaveBeenCalledWith("Couldn't change the agent's memory");
  expect(popover()).toBeTruthy();
});

it("gives the chat back with Undo on the line, but not during a run", async () => {
  await showLine();
  expect(host.querySelector('[role=group]')!.getAttribute("aria-label")).toBe("The agent's memory was cleared here");
  await click("Undo");
  expect(chat.setFreshStart).toHaveBeenCalledExactlyOnceWith({ id: conversationId, fresh: false });
  await showLine(true);
  expect(button("Undo").disabled).toBe(true);
});
