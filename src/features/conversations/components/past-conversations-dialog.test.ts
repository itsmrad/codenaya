import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { useConversations, useMessageSearch } from "../hooks/use-conversations";
import { PastConversationsDialog } from "./past-conversations-dialog";

vi.mock("../hooks/use-conversations", () => ({ useConversations: vi.fn(), useMessageSearch: vi.fn() }));

// Render the body in Node without the browser portal or command filtering.
vi.mock("@/components/ui/command", () => {
  const wrapper = ({ children }: { children: ReactNode }) => createElement("div", null, children);
  return {
    CommandDialog: wrapper,
    CommandInput: () => null,
    CommandList: wrapper,
    CommandEmpty: wrapper,
    CommandGroup: ({ children }: { children: ReactNode }) => createElement("section", null, children),
    CommandItem: wrapper,
  };
});

const render = (
  conversations: ReturnType<typeof useConversations>,
  hits: ReturnType<typeof useMessageSearch> | "loading" = null,
) => {
  vi.mocked(useMessageSearch).mockReturnValue(hits === "loading" ? undefined : hits);
  vi.mocked(useConversations).mockReturnValue(conversations);
  return renderToStaticMarkup(createElement(PastConversationsDialog, {
    projectId: "project" as Parameters<typeof useConversations>[0],
    open: true, onOpenChange: () => {}, onSelect: () => {},
  }));
};

it("announces loading without mounting the empty state or group", () => {
  const html = render(undefined);
  expect(html).toMatch(/role="status"[^>]*>Loading conversations…</);
  expect(html).not.toContain("No conversations found.");
  expect(html).not.toContain("<section");
});

it("mounts the empty state after conversations resolve", () => {
  const html = render([]);
  expect(html).toContain("No conversations found.");
  expect(html).not.toContain("Loading conversations…");
});

it("renders resolved conversations and keeps the search empty state available", () => {
  const html = render([{
    _id: "conversation", _creationTime: 0, title: "Earlier conversation",
  }] as NonNullable<ReturnType<typeof useConversations>>);
  expect(html).toContain("<section");
  expect(html).toContain("Earlier conversation");
  expect(html).toContain("No conversations found.");
  expect(html).not.toContain("Loading conversations…");
});

it("lists the messages found, with their chat, instead of the empty state", () => {
  const html = render([], [{
    messageId: "m1", shownIn: "m1", conversationId: "c1", title: "Old try", archived: true,
    role: "user", createdAt: 0, snippet: "Make the header blue",
  }] as unknown as ReturnType<typeof useMessageSearch>);
  expect(html).toContain("Make the header blue");
  expect(html).toContain("You in Old try");
  expect(html).toContain("Archived");
  expect(html).not.toContain("No conversations found.");
});

it("says it is searching before it says nothing was found", () => {
  const html = render([], "loading");
  expect(html).toMatch(/role="status"[^>]*>Searching messages…</);
  expect(html).not.toContain("No conversations found.");
});

it("lists pinned conversations first, and leads to the manage screen", () => {
  const html = render([
    { _id: "new", _creationTime: 0, title: "Newest" },
    { _id: "pinned", _creationTime: 0, title: "Kept", pinnedAt: 1 },
  ] as NonNullable<ReturnType<typeof useConversations>>);
  expect(html.indexOf("Kept")).toBeLessThan(html.indexOf("Newest"));
  expect(html).toContain("Pinned");
  expect(html).toContain("Manage chats");
});
