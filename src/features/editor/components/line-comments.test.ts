// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

/** Newer Node versions define an empty `localStorage` of their own over the test DOM's. */
const storage = vi.hoisted(() => {
  const items = new Map<string, string>();
  const fake = {
    get length() {
      return items.size;
    },
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
    key: (index: number) => [...items.keys()][index] ?? null,
  };
  Object.defineProperty(globalThis, "localStorage", { value: fake, configurable: true });
  return fake;
});
const files = vi.hoisted(() => ({ content: "one\ntwo\nthree" as string | null }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock("sonner", () => ({ toast }));
vi.mock("@/features/projects/hooks/use-files", () => ({
  useFiles: () => (files.content === null ? [] : [{ _id: "f1", name: "app.tsx", type: "file" }]),
}));
vi.mock("convex/react", () => ({
  useQueries: (queries: Record<string, unknown>) =>
    Object.fromEntries(Object.keys(queries).map((id) => [id, { content: files.content }])),
}));

import { useChatStore } from "@/features/conversations/store/use-chat-store";
import { LINE_COMMENTS_KEY, clearAllChatDrafts } from "@/features/conversations/store/clear-chat-drafts";
import { useLineCommentsStore } from "../store/use-line-comments";
import { type CommentTarget, LineComments } from "./line-comments";

const projectId = "p1" as Id<"projects">;
const target: CommentTarget = { path: "app.tsx", content: "one\ntwo\nthree", startLine: 2, endLine: 3 };
const onTargetChange = vi.fn();
let root: Root;

const render = (picked: CommentTarget | null = null, project = projectId) =>
  act(async () => root.render(createElement(LineComments, { projectId: project, target: picked, onTargetChange })));
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent) === label)!;
const type = (element: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
const field = (label: string) =>
  document.getElementById([...document.querySelectorAll("label")].find((el) => el.textContent === label)!.htmlFor) as HTMLInputElement;
const add = async (text = "Rename this") => {
  await render(target);
  await type(field("Comment"), text);
  await act(async () => button("Add comment").click());
  await render();
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  storage.clear();
  files.content = "one\ntwo\nthree";
  useLineCommentsStore.setState({ comments: [] });
  useChatStore.setState({ queuedMessage: null, sendPending: false });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("collects comments, sends them as one message, and clears them once the chat has it", async () => {
  await add();
  await add("And this");
  expect(document.body.textContent).toContain("2 comments");

  await act(async () => button("Send to chat").click());
  const { queuedMessage } = useChatStore.getState();
  expect(queuedMessage).toMatchObject({ projectId });
  expect(queuedMessage!.text).toContain("File: app.tsx (Lines 2-3)\n```\ntwo\nthree\n```\nRename this");
  expect(queuedMessage!.text).toContain("And this");
  expect(useLineCommentsStore.getState().comments).toHaveLength(2);

  await act(async () => useChatStore.getState().finishQueuedMessage("sent"));
  expect(useLineCommentsStore.getState().comments).toEqual([]);
});

it("keeps them when the message is refused", async () => {
  await add();
  await act(async () => button("Send to chat").click());
  await act(async () => useChatStore.getState().finishQueuedMessage("blocked"));
  expect(document.body.textContent).toContain("1 comment");
});

it("says when the lines changed or the file is gone, and removes one", async () => {
  await add();
  files.content = "one\nTWO\nthree";
  await render(null, "other" as Id<"projects">);
  expect(document.body.textContent).toBe("");
  await render();
  expect(document.body.textContent).toContain("These lines have changed since.");
  files.content = null;
  await render(null, "other" as Id<"projects">);
  await render();
  expect(document.body.textContent).toContain("This file is no longer there.");
  await act(async () => button("Remove the comment on app.tsx, lines 2–3").click());
  expect(document.body.textContent).toBe("");
});

it("takes other lines than the selected ones, within the file", async () => {
  await render(target);
  await type(field("Comment"), "x");
  await type(field("To line"), "9");
  expect(document.querySelector("[role=alert]")!.textContent).toBe("Choose lines from 1 to 3, the first one first.");
  expect(button("Add comment").disabled).toBe(true);
  await type(field("From line"), "1");
  await type(field("To line"), "1");
  await act(async () => button("Add comment").click());
  expect(useLineCommentsStore.getState().comments[0]).toMatchObject({ startLine: 1, endLine: 1, quote: "one" });
});

it("refuses files that hold secrets", async () => {
  await render({ ...target, path: "config/.env" });
  await type(field("Comment"), "x");
  await act(async () => button("Add comment").click());
  expect(toast.error).toHaveBeenCalledOnce();
  expect(useLineCommentsStore.getState().comments).toEqual([]);
});

it("saves comments for the next visit and drops them on sign-out", async () => {
  await add();
  vi.resetModules();
  const { useLineCommentsStore: reloaded } = await import("../store/use-line-comments");
  expect(reloaded.getState().comments).toMatchObject([{ path: "app.tsx", text: "Rename this" }]);

  await act(async () => clearAllChatDrafts());
  expect(storage.getItem(LINE_COMMENTS_KEY)).toBeNull();
  expect(useLineCommentsStore.getState().comments).toEqual([]);
});
