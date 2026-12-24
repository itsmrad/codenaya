// @vitest-environment happy-dom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

const convex = vi.hoisted(() => ({ overview: undefined as unknown, create: vi.fn() }));
vi.mock("convex/react", async (original) => ({
  ...(await original<object>()),
  useQuery: () => convex.overview,
  useMutation: () => convex.create,
}));

import { LeadChatDialog, LeadChatList, LeadLink } from "./lead-chat";

let root: Root;
let host: HTMLElement;
const show = (node: ReactNode) => act(async () => root.render(node));
const button = (name: string) => [...document.querySelectorAll("button")].find((el) => el.textContent?.includes(name))!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  convex.create.mockReset().mockResolvedValue("c9");
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("lists each chat with its state, and opens the one pressed", async () => {
  const onSelect = vi.fn();
  const list = createElement(LeadChatList, { conversationId: "lead" as Id<"conversations">, onSelect });
  convex.overview = undefined;
  await show(list);
  expect(host.textContent).toBe("");
  convex.overview = { maxChats: 3, started: 2, maxCredits: 20, creditsUsed: 7, chats: [{ conversationId: "a", title: "Page", state: "working" }, { conversationId: "b", title: "Form", state: "waiting" }] };
  await show(createElement(LeadChatList, { conversationId: "lead" as Id<"conversations">, onSelect, key: "loaded" }));
  expect(host.textContent).toContain("2 of 3 chats started, 7 of 20 credits used");
  expect([...host.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["PageWorking", "FormWaiting"]);
  await act(async () => button("Form").click());
  expect(onSelect).toHaveBeenCalledWith("b");
});

const type = (box: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
});

it("changes the limits of a lead, never below the chats it started", async () => {
  convex.overview = { maxChats: 3, started: 2, maxCredits: 20, creditsUsed: 7, chats: [] };
  await show(createElement(LeadChatList, { conversationId: "lead" as Id<"conversations">, onSelect: vi.fn() }));
  await act(async () => button("Change limits").click());
  const input = document.querySelector<HTMLInputElement>("#lead-chats")!;
  expect([input.value, document.querySelector<HTMLInputElement>("#lead-credits")!.value]).toEqual(["3", "20"]);
  await type(input, "1");
  await act(async () => button("Save").click());
  expect(convex.create).not.toHaveBeenCalled();
  expect(document.querySelector("#lead-chats-help")?.textContent).toBe("Enter a whole number from 2 to 10. It started 2 already.");
  await type(input, "5");
  await act(async () => button("Save").click());
  expect(convex.create).toHaveBeenCalledWith({ conversationId: "lead", maxChats: 5, maxCredits: 20 });
  expect(document.querySelector("[role=dialog]")).toBeNull();
});

it("leads back from a started chat, unless its lead was deleted", async () => {
  const onSelect = vi.fn();
  const link = (key: string) => createElement(LeadLink, { key, leadId: "lead" as Id<"conversations">, onSelect });
  convex.overview = null;
  await show(link("deleted"));
  expect(host.textContent).toBe("");
  convex.overview = { _id: "lead", title: "Shop" };
  await show(link("there"));
  await act(async () => button("Started by the lead chat “Shop”").click());
  expect(onSelect).toHaveBeenCalledWith("lead");
});

it("creates a lead chat only with a limit in range", async () => {
  const onCreated = vi.fn();
  const onOpenChange = vi.fn();
  await show(createElement(LeadChatDialog, { projectId: "p" as Id<"projects">, open: true, onOpenChange, onCreated }));
  const input = document.querySelector<HTMLInputElement>("#lead-chats")!;
  await type(input, "11");
  await act(async () => button("Create").click());
  expect(convex.create).not.toHaveBeenCalled();
  expect(document.querySelector("#lead-chats-help")?.textContent).toContain("from 1 to 10");
  await type(input, "4");
  const credits = document.querySelector<HTMLInputElement>("#lead-credits")!;
  await type(credits, "");
  await act(async () => button("Create").click());
  expect(convex.create).not.toHaveBeenCalled();
  expect(document.querySelector("#lead-credits-help")?.textContent).toContain("at least 1");
  await type(credits, "50");
  await act(async () => button("Create").click());
  expect(convex.create).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p", maxChats: 4, maxCredits: 50 }));
  expect(onCreated).toHaveBeenCalledWith("c9");
  expect(onOpenChange).toHaveBeenCalledWith(false);
});
