// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { addChatElement, chatDraftKey, setActiveChatDraft, updateChatDraft } from "@/features/conversations/store/chat-drafts";

import type { Id } from "../../../../convex/_generated/dataModel";
import { ElementOrigin } from "./element-origin";

const rows = vi.hoisted(() => {
  const row = (_id: string, name: string, parentId?: string, type = "file") => ({ _id, name, parentId, type });
  return [
    row("src", "src", undefined, "folder"), row("app", "App.tsx", "src"), row("form", "Form.tsx", "src"),
    row("web", "web", undefined, "folder"), row("websrc", "src", "web", "folder"), row("webapp", "App.tsx", "websrc"),
  ];
});
vi.mock("convex/react", () => ({ useConvex: () => ({}) }));
vi.mock("@/features/projects/hooks/use-files", () => ({ useFiles: () => rows }));

const draft = chatDraftKey("p", null);
const onOpenFile = vi.fn();
const onClose = vi.fn();
let root: Root;
let host: HTMLElement;
let key: string;

const show = (own: boolean, ...files: string[]) =>
  act(async () => root.render(createElement(ElementOrigin, {
    projectId: "p" as Id<"projects">, picked: { key, sources: { own, files } }, onOpenFile, onShowChat: () => {}, onClose,
  })));
const text = () => host.textContent?.replaceAll("\u00a0", " ");
const press = (name: string) => act(async () => host.querySelector<HTMLElement>(`[aria-label="${name}"]`)!.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onOpenFile.mockReset();
  onClose.mockReset();
  setActiveChatDraft(draft);
  key = addChatElement({ tag: "button", text: "Send", outerHTML: "<button>", domPath: "body" }) as string;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  updateChatDraft(draft, { elements: [] });
  setActiveChatDraft(null);
  vi.unstubAllGlobals();
});

it("names the file an element was made in and the one that uses it", async () => {
  await show(true, "/src/Form.tsx", "/src/App.tsx");
  expect(text()).toBe("Made in Form.tsxused in App.tsx");
  await press("Open App.tsx in Code");
  expect(onOpenFile).toHaveBeenCalledWith("app");
  await press("Close");
  expect(onClose).toHaveBeenCalled();
});

it("claims only a use when the element's own file is not known", async () => {
  await show(false, "/src/Form.tsx", "/src/App.tsx");
  expect(text()).toBe("Used in Form.tsx");
  await show(true, "/src/Gone.tsx", "/src/App.tsx");
  expect(text()).toBe("Used in App.tsx");
});

it("finds a file named from the disk's root by its longest path, and ignores any other", async () => {
  await show(true, "/home/user/web/src/App.tsx");
  await press("Open App.tsx in Code");
  expect(onOpenFile).toHaveBeenCalledWith("webapp");
  await show(true, "/etc/passwd", "/other/notsrc/App.tsx");
  expect(text()).toBe("");
});

it("goes when the element leaves the message", async () => {
  await show(true, "/src/Form.tsx");
  expect(text()).toBe("Made in Form.tsx");
  await act(async () => updateChatDraft(draft, { elements: [] }));
  expect(text()).toBe("");
});
