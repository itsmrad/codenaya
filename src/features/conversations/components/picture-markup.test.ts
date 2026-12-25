// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PromptInput, PromptInputTextarea } from "@/components/ai-elements/prompt-input";

import { EMPTY_DRAFT, chatDraftKey, readChatDraft, updateChatDraft, useChatDraft } from "../store/chat-drafts";
import { ComposerChips } from "./composer-attachments";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn() } }));

const key = chatDraftKey("p1", "c1");
const onSubmit = vi.fn();
const drawn = vi.fn();
let host: HTMLElement;
let root: Root;

const Box = () =>
  createElement(PromptInput, { onSubmit, maxFiles: 1 },
    createElement(ComposerChips, { draftKey: key, draft: useChatDraft(key) }),
    createElement(PromptInputTextarea));

const query = <T extends Element>(selector: string) => document.querySelector<T>(selector);
const button = (name: string) =>
  [...document.querySelectorAll("button")].find((found) => found.textContent === name || found.getAttribute("aria-label") === name);
const click = (name: string) => act(async () => button(name)!.click());
const pointer = (type: string, x: number, y: number) =>
  act(async () => void query("[data-testid=picture-markup]")!.dispatchEvent(
    new PointerEvent(type, { bubbles: true, button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y }),
  ));
const drag = async (from: [number, number], to = from) => {
  await pointer("pointerdown", ...from);
  await pointer("pointermove", ...to);
  await pointer("pointerup", ...to);
};
const input = () => query<HTMLInputElement>('[aria-label="Note for this part of the picture"]');
const write = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
  input()!.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (target: Element, name: string) =>
  act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })));
const attach = (name: string) => act(async () => {
  const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(picker, "files", { value: [new File(["png"], name, { type: "image/png" })], configurable: true });
  picker.dispatchEvent(new Event("change", { bubbles: true }));
});

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  HTMLElement.prototype.setPointerCapture = () => {};
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(200);
  const context = { drawImage() {}, scale: drawn, beginPath() {}, lineTo() {}, stroke() {}, arc() {}, fill() {}, fillText: drawn };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done, type) => done(new Blob(["marked"], { type })));
  updateChatDraft(key, { ...EMPTY_DRAFT, text: "Fix these" });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(Box)));
  await attach("shot.png");
  // Its own chunk, which loads with the first picture.
  await act(async () => void (await vi.waitFor(() => expect(button("Mark up shot.png")).toBeTruthy())));
  await click("Mark up shot.png");
  await act(async () => void query("[role=dialog] img")!.dispatchEvent(new Event("load")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("draws numbered marks into the picture and puts the notes below the text, without sending", async () => {
  await drag([20, 10], [100, 50]);
  await write("make this bigger");
  await press(input()!, "Enter");
  await drag([150, 80]);
  await write("wrong colour");
  await click("Add note");
  expect(button("Mark up shot.png")).toBeTruthy();
  const before = host.querySelector("li img")!.getAttribute("src");
  await click("Done");

  expect(query("[role=dialog]")).toBeNull();
  // Twice as large as shown, with both numbers.
  expect(drawn.mock.calls).toEqual([[2, 2], ["1", 20, 12], ["2", 150, 80]]);
  expect(readChatDraft(key).text).toBe("Fix these\nNote 1 on the picture: make this bigger\nNote 2 on the picture: wrong colour");
  // It took the old one's place, though the message may have one picture only.
  expect(host.querySelectorAll("li")).toHaveLength(1);
  expect(host.querySelector("li img")!.getAttribute("src")).not.toBe(before);
  expect(onSubmit).not.toHaveBeenCalled();
});

it("drops the open note on Esc, then leaves everything as it was", async () => {
  await drag([20, 10]);
  await write("never mind");
  await press(input()!, "Escape");
  expect(input()).toBeNull();
  expect(button("Done")!.disabled).toBe(true);
  await press(document.body, "Escape");
  expect(query("[role=dialog]")).toBeNull();
  expect(readChatDraft(key).text).toBe("Fix these");
});

it("keeps the notes when the picture can't be drawn on", async () => {
  vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation((done) => done(null));
  await drag([20, 10]);
  await write("bigger");
  await click("Add note");
  await click("Done");
  expect(toast.error).toHaveBeenCalledOnce();
  expect(button("Done")!.disabled).toBe(false);
  expect(readChatDraft(key).text).toBe("Fix these");
});
