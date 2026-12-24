// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { pinnedFirst } from "../pinned-first";
import { ManageChatsDialog } from "./manage-chats-dialog";

const data = vi.hoisted(() => ({
  chats: [] as unknown,
  archived: [] as unknown,
  rename: vi.fn(),
  setPinned: vi.fn(),
  setArchived: vi.fn(),
  removeMany: vi.fn(),
  error: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: data.error, success: vi.fn() } }));
vi.mock("../hooks/use-conversations", () => ({
  useConversations: () => data.chats,
  useArchivedConversations: () => data.archived,
  useManageConversations: () => data,
}));

const chat = (id: string, title: string, fields: object = {}) => ({ _id: id, _creationTime: 1, title, ...fields });

let root: Root;
const onClose = vi.fn();
const onSelect = vi.fn();
const render = () => act(async () => root.render(createElement(ManageChatsDialog, {
  projectId: "p1" as Id<"projects">, onClose, onSelect,
})));
const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=checkbox], input")]
  .find((item) => (item.getAttribute("aria-label") ?? item.textContent) === name)!;
const click = (name: string) => act(async () => named(name).click());
const openMenu = (title: string) => act(async () => {
  named(`Actions for ${title}`).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
});
const type = (name: string, value: string) => act(async () => {
  const input = named(name) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  data.chats = [chat("a", "Header"), chat("b", "Footer", { pinnedAt: 5 })];
  data.archived = [chat("c", "Old try", { archivedAt: 9 })];
  for (const change of [data.rename, data.setPinned, data.setArchived, data.removeMany]) change.mockResolvedValue(null);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

it("lists pinned chats first and leaves the given list as it was", () => {
  const chats = [{ id: 1 }, { id: 2, pinnedAt: 1 }, { id: 3 }, { id: 4, pinnedAt: 2 }];
  expect(pinnedFirst(chats).map(({ id }) => id)).toEqual([4, 2, 1, 3]);
  expect(chats[0].id).toBe(1);
});

it("pins a chat, archives one and restores an archived one", async () => {
  await openMenu("Header");
  await click("Pin");
  expect(data.setPinned).toHaveBeenCalledWith({ id: "a", pinned: true });
  await openMenu("Footer");
  expect(named("Unpin")).toBeDefined();
  await click("Archive");
  expect(data.setArchived).toHaveBeenCalledWith({ id: "b", archived: true });
  await openMenu("Old try");
  expect(named("Pin")).toBeUndefined();
  await click("Restore");
  expect(data.setArchived).toHaveBeenCalledWith({ id: "c", archived: false });
});

it("renames a chat, and keeps the field open with the reason when it is refused", async () => {
  await openMenu("Header");
  await click("Rename");
  await type("Chat name", "Top bar");
  data.rename.mockRejectedValueOnce(new ConvexError({ code: "NOT_FOUND", message: "This chat no longer exists." }));
  await click("Save");
  expect(data.error).toHaveBeenCalledWith("This chat no longer exists.");
  expect(named("Chat name")).toBeDefined();
  await click("Save");
  expect(data.rename).toHaveBeenLastCalledWith({ id: "a", title: "Top bar" });
  expect(named("Chat name")).toBeUndefined();
});

it("deletes only after the confirm, and only selected chats that the search still shows", async () => {
  await click("Select all");
  await click("Select Header");
  await type("Search chats by name", "o");
  await click("Delete selected");
  expect(document.querySelector("[role=alertdialog]")!.textContent).toContain("Delete 2 chats?");
  expect(data.removeMany).not.toHaveBeenCalled();
  await click("Delete");
  expect(data.removeMany).toHaveBeenCalledWith({ projectId: "p1", ids: ["b", "c"] });
});

it("opens a chat, also an archived one", async () => {
  await act(async () => [...document.querySelectorAll<HTMLElement>("li button")]
    .find((item) => item.textContent?.startsWith("Old try"))!.click());
  expect(onSelect).toHaveBeenCalledWith("c");
  expect(onClose).toHaveBeenCalled();
});
