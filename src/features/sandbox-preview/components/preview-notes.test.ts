// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { chatDraftKey, readChatDraft, setActiveChatDraft } from "@/features/conversations/store/chat-drafts";

import { pickArea } from "../utils/preview-area";
import { PreviewNotes } from "./preview-notes";

vi.mock("../utils/preview-area", async (original) => ({
  ...(await original<typeof import("../utils/preview-area")>()),
  pickArea: vi.fn(),
}));

const element = {
  tag: "button", id: "", classes: [], text: "Save", outerHTML: "<button>Save</button>", domPath: "button",
  siblingText: "", rect: { x: 0, y: 0, width: 10, height: 10 },
};
const key = chatDraftKey("project_a", "conversation_1");
const onClose = vi.fn();
let host: HTMLElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  HTMLElement.prototype.setPointerCapture = () => {};
  vi.mocked(pickArea).mockResolvedValue(element);
  setActiveChatDraft(key);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  const frameRef = { current: { contentWindow: {}, offsetWidth: 100, clientLeft: 0, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100 }) } as unknown as HTMLIFrameElement };
  await act(async () => root.render(createElement(PreviewNotes, { frameRef, previewUrl: "https://a.example", onClose })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const pointer = (type: string, x: number, y: number) => act(async () => {
  host.querySelector("[data-testid=preview-notes]")!.dispatchEvent(
    new PointerEvent(type, { bubbles: true, button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y }),
  );
});
const draw = async (...points: [number, number][]) => {
  await pointer("pointerdown", ...points[0]);
  for (const point of points.slice(1)) await pointer("pointermove", ...point);
  await pointer("pointerup", ...points.at(-1)!);
};
const input = () => host.querySelector("input");
const button = (name: string) => [...host.querySelectorAll("button")].find(({ textContent }) => textContent === name)!;
const write = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
  input()!.dispatchEvent(new Event("input", { bubbles: true }));
});
const click = (name: string) => act(async () => button(name).click());
const escape = () => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));

it("collects notes on circled areas and spots in the message, then reports how many", async () => {
  await draw([10, 10], [60, 10], [60, 50], [10, 50]);
  expect(vi.mocked(pickArea).mock.lastCall?.[2]).toEqual({ x: 10, y: 10, width: 50, height: 40 });
  expect(button("Add note").disabled).toBe(true);
  await write("more space here");
  await click("Add note");
  expect(input()).toBeNull();

  await draw([80, 80]);
  expect(vi.mocked(pickArea).mock.lastCall?.[2]).toEqual({ x: 80, y: 80, width: 0, height: 0 });
  await write("move this up");
  await click("Add note");

  const draft = readChatDraft(key);
  expect(draft.text).toBe('Note on <button> "Save": more space here\nNote on <button> "Save": move this up');
  expect(draft.elements).toHaveLength(2);
  expect(host.querySelector("[role=status]")!.textContent).toContain("2 notes in your message");
  await click("Done");
  expect(onClose).toHaveBeenCalledExactlyOnceWith(2);
});

it("keeps a note being written from a stray click, and drops it on Esc before leaving", async () => {
  await draw([10, 10]);
  await write("half a thought");
  await draw([70, 70]);
  expect(input()!.value).toBe("half a thought");
  await escape();
  expect(input()).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  await escape();
  expect(onClose).toHaveBeenCalledExactlyOnceWith(0);
});

it("says so when the app can't tell what is there, and lets nothing be added", async () => {
  vi.mocked(pickArea).mockResolvedValue(null);
  await draw([10, 10]);
  await write("bigger");
  expect(host.querySelector("[role=alert]")!.textContent).toContain("restart the preview");
  expect(button("Add note").disabled).toBe(true);
});
