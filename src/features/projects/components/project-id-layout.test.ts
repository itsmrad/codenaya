// @vitest-environment happy-dom
import { act, createElement, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useChatStore } from "@/features/conversations/store/use-chat-store";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useLinkedChat } from "../hooks/use-linked-chat";
import { useChatPanelStore } from "../store/use-chat-panel-store";
import { ideLayoutKey, loadIdeLayout, saveIdeLayout } from "../utils/ide-session";
import { ProjectIdLayout } from "./project-id-layout";

interface Panes {
  defaultSizes: number[];
  onChange: (sizes: number[]) => void;
  onDragEnd: (sizes: number[]) => void;
  onVisibleChange: (index: number, visible: boolean) => void;
}

/** The real layout around a stand-in for the split panes, which need a browser's sizes. */
const page = vi.hoisted(() => ({ panes: null as unknown, chatVisible: true, mounts: 0, search: "", chats: undefined as undefined | { _id: string }[] }));
vi.mock("allotment", async () => {
  const react = await import("react");
  const Allotment = ({ children, ...panes }: { children: ReactNode }) => {
    page.panes = panes;
    react.useEffect(() => void (page.mounts += 1), []);
    return react.createElement("div", null, react.createElement("i", { "data-testid": "sash" }), children);
  };
  const Pane = ({ children, visible }: { children: ReactNode; visible?: boolean }) => {
    if (visible !== undefined) page.chatVisible = visible;
    return react.createElement("div", null, children);
  };
  return { Allotment: Object.assign(Allotment, { Pane }) };
});
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(page.search) }));
vi.mock("@/features/conversations/hooks/use-conversations", () => ({ useConversations: () => page.chats }));
vi.mock("@/hooks/use-mobile", () => ({ useIsCompact: () => false }));
vi.mock("@/lib/command-palette", () => ({ useProjectCommands: () => {} }));
vi.mock("@/features/conversations/components/conversation-sidebar", () => ({ ConversationSidebar: () => null }));
vi.mock("@/features/integrations/components/project-integrations-context", () => ({
  ProjectIntegrationsProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../hooks/use-project-marks", () => ({ useMarkProjectSeen: () => {} }));

const showChat = vi.fn();
const Work = ({ projectId }: { projectId: string }) => {
  useLinkedChat(projectId, showChat);
  return null;
};

let root: Root;
let host: HTMLElement;
const Page = ({ projectId }: { projectId: string }) =>
  createElement(
    ProjectIdLayout,
    { projectId: projectId as Id<"projects"> } as ComponentProps<typeof ProjectIdLayout>,
    createElement(Work, { projectId }),
  );
/** Keyed as Next keys the page: another project is another page. */
const open = (projectId: string) => act(async () => root.render(createElement(Page, { key: projectId, projectId })));
const leave = () => act(async () => root.render(null));
const panes = () => page.panes as Panes;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => void saved.set(key, value),
  });
  page.mounts = 0;
  page.search = "";
  page.chats = [{ _id: "c1" }, { _id: "c2" }];
  showChat.mockClear();
  useChatStore.setState({ selectedConversations: {} });
  useChatPanelStore.setState({ isHidden: false });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("keeps a closed chat panel closed in its own project only", async () => {
  await open("a");
  expect(page.chatVisible).toBe(true);
  await act(async () => panes().onVisibleChange(0, false));
  expect(page.chatVisible).toBe(false);

  await open("b");
  expect(page.chatVisible).toBe(true);
  await leave();
  await open("a");
  expect(page.chatVisible).toBe(false);

  await act(async () => useChatPanelStore.getState().setHidden(false));
  await leave();
  await open("a");
  expect(page.chatVisible).toBe(true);
});

it("opens the chat panel at the width it was left at, without a new split view", async () => {
  await open("a");
  expect(panes().defaultSizes).toEqual([400, 1040]);
  await act(async () => panes().onDragEnd([600, 1400]));
  // Dragged shut: the width it had stays.
  await act(async () => panes().onDragEnd([0, 2000]));
  expect(page.mounts).toBe(1);
  await leave();
  await open("a");
  const [chat, rest] = panes().defaultSizes;
  expect(chat / (chat + rest)).toBeCloseTo(0.3);
  await open("b");
  expect(panes().defaultSizes).toEqual([400, 1040]);
});

it("saves the width a double click on the divider goes back to, and nothing on other double clicks", async () => {
  await open("a");
  await act(async () => panes().onChange([400, 1600]));
  const doubleClick = (target: Element) => act(async () => void target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  await doubleClick(host.querySelector("[data-chat-pane]")!);
  expect(loadIdeLayout("a").chatShare).toBeUndefined();
  await doubleClick(host.querySelector('[data-testid="sash"]')!);
  expect(loadIdeLayout("a").chatShare).toBeCloseTo(0.2);
});

it("opens on its defaults when what was saved can't be used", async () => {
  localStorage.setItem(ideLayoutKey("a"), '{"chatHidden":1,"chatShare":"wide"}');
  await open("a");
  expect(page.chatVisible).toBe(true);
  expect(panes().defaultSizes).toEqual([400, 1040]);
});

it("a link to a chat picks it, shows a closed panel and leaves the address", async () => {
  saveIdeLayout("a", { chatHidden: true, chatId: "c1" });
  window.history.replaceState(null, "", "/projects/a?engine=x&chat=c2");
  page.search = "engine=x&chat=c2";
  await open("a");
  expect(useChatStore.getState().selectedConversations).toEqual({ a: "c2" });
  expect(loadIdeLayout("a")).toEqual({ chatHidden: false, chatId: "c2" });
  expect(page.chatVisible).toBe(true);
  expect(showChat).toHaveBeenCalled();
  expect(window.location.search).toBe("?engine=x");
});

it("a link waits for the project's chats, and one that isn't among them changes nothing", async () => {
  saveIdeLayout("a", { chatHidden: true, chatId: "c1" });
  window.history.replaceState(null, "", "/projects/a?chat=elsewhere");
  page.search = "chat=elsewhere";
  page.chats = undefined;
  await open("a");
  expect(window.location.search).toBe("?chat=elsewhere");
  page.chats = [{ _id: "c1" }];
  await open("a");
  expect(window.location.search).toBe("");
  expect(useChatStore.getState().selectedConversations).toEqual({});
  expect(loadIdeLayout("a")).toEqual({ chatHidden: true, chatId: "c1" });
  expect(showChat).not.toHaveBeenCalled();
});
