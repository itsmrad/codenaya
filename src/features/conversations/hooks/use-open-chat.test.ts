// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import { ideLayoutKey } from "../../projects/utils/ide-session";
import { useChatStore } from "../store/use-chat-store";

/** Chats by id as `getById` answers: missing here is still loading, null is deleted. */
const chats = vi.hoisted(() => ({ byId: {} as Record<string, object | null>, listed: [] as { _id: string }[] }));
vi.mock("./use-conversations", () => ({
  useConversation: (id: string | null) => (id ? chats.byId[id] : undefined),
  useConversations: () => chats.listed,
  useCreateConversation: () => vi.fn(),
}));

import { useOpenChat } from "./use-open-chat";

const projectId = "p1" as Id<"projects">;
let root: Root;
let host: HTMLElement;
const Probe = () => {
  const { activeConversationId, activeConversation } = useOpenChat(projectId);
  return `${activeConversationId}: ${activeConversation?.title}`;
};
/** The open chat's id and title. */
const render = () => {
  act(() => root.render(createElement(Probe)));
  return host.textContent;
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  root = createRoot(host);
  chats.listed = [{ _id: "newest" }];
  chats.byId = { newest: { _id: "newest", title: "Newest" }, picked: { _id: "picked", title: "Picked" } };
  useChatStore.setState({ selectedConversations: { p1: "picked" as Id<"conversations"> } });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("keeps the picked chat while it loads and when it is not in the list, as one put away", () => {
  delete chats.byId.picked;
  expect(render()).toBe("picked: undefined");
  chats.byId.picked = { _id: "picked", title: "Picked" };
  expect(render()).toBe("picked: Picked");
});

it("opens the newest chat once the picked one is deleted, or none", () => {
  chats.byId.picked = null;
  expect(render()).toBe("newest: Newest");
  chats.listed = [];
  expect(render()).toBe("null: undefined");
});

describe("the chat saved in the visit before", () => {
  const saved = { _id: "picked" };
  const newest = { _id: "newest" };
  beforeEach(() => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => (key === ideLayoutKey(projectId) ? JSON.stringify({ chatId: "picked" }) : null),
    });
    useChatStore.setState({ selectedConversations: {} });
    chats.listed = [newest, saved];
  });

  it("opens again, stays open once put away, and gives way to the newest once deleted", () => {
    expect(render()).toBe("picked: Picked");
    chats.listed = [newest];
    expect(render()).toBe("picked: Picked");
    chats.byId.picked = null;
    expect(render()).toBe("newest: Newest");
  });

  it("does not replace the open chat when it is listed again later", () => {
    chats.listed = [newest];
    expect(render()).toBe("newest: Newest");
    chats.listed = [newest, saved];
    expect(render()).toBe("newest: Newest");
  });
});
