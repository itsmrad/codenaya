// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { contextText, documentContext } from "../attached-documents";
import { asQuote } from "../quote";
import type { Rerun } from "../rerun";
import { RerunDialog } from "./rerun-dialog";

vi.mock("./agent-model-select", () => ({
  AgentModelSelect: ({ value, onValueChange }: { value: { modelId: string }; onValueChange: (model: { modelId: string }) => void }) =>
    createElement("button", { onClick: () => onValueChange({ modelId: "other" }) }, `Model: ${value.modelId}`),
}));
vi.mock("./checkpoint-dialogs", () => ({
  RestorePlan: ({ checkpointId }: { checkpointId: string }) => createElement("p", null, `Files of ${checkpointId}`),
}));

const onClose = vi.fn();
const onRun = vi.fn<(rerun: Rerun, text: string, model: { modelId: string }) => Promise<boolean>>();
const request: Rerun = {
  content: "Make it blue", images: [], elements: [], mode: undefined, later: 0, replyId: "a1", startedGoal: false,
  replace: { messageId: "u1", checkpointId: "c1", lastSeenId: "a1" },
};

let root: Root;
let host: HTMLElement;
const show = (rerun: Rerun | null, busy = false) =>
  act(async () => root.render(createElement(RerunDialog, { rerun, model: { modelId: "first" }, busy, onClose, onRun })));
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const box = () => dialog()!.querySelector("textarea")!;
const button = (name: string) => [...dialog()!.querySelectorAll("button")].find(({ textContent }) => textContent === name)!;
const click = (name: string) => act(async () => button(name).click());
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onClose.mockReset();
  onRun.mockReset().mockResolvedValue(true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("sends the changed text on the picked model, and closes", async () => {
  await show(request);
  expect(box().value).toBe("Make it blue");
  await type("Make it green");
  await click("Model: first");
  await click("Run again");
  expect(onRun).toHaveBeenCalledExactlyOnceWith(request, "Make it green", { modelId: "other" });
  expect(onClose).toHaveBeenCalledOnce();
});

it("stays open with the text when nothing was sent", async () => {
  onRun.mockResolvedValue(false);
  await show(request);
  await type("Make it green");
  await click("Run again");
  expect(onClose).not.toHaveBeenCalled();
  expect(box().value).toBe("Make it green");
  expect(button("Run again").disabled).toBe(false);
});

it("can't be sent twice while it starts", async () => {
  onRun.mockReturnValue(new Promise(() => {}));
  await show(request);
  await click("Run again");
  expect(button("Starting…").disabled).toBe(true);
  expect(button("Cancel").disabled).toBe(true);
});

it("says which files go back, or that they stay", async () => {
  await show({ ...request, later: 2 });
  expect(dialog()!.textContent).toContain("its reply and the 2 requests after it");
  expect(dialog()!.textContent).toContain("Files of c1");

  await show({ ...request, replace: { ...request.replace, checkpointId: null } });
  expect(dialog()!.textContent).toContain("your files stay as they are now");
  expect(dialog()!.textContent).not.toContain("Files of");
});

it("says that a goal's message runs once, without the goal", async () => {
  const note = "This starts one normal run, without the goal.";
  await show(request);
  expect(dialog()!.textContent).not.toContain(note);
  await show({ ...request, startedGoal: true });
  expect(dialog()!.textContent).toContain(note);
});

it("waits for a run, and for a text unless pictures go along", async () => {
  await show(request, true);
  expect(button("Run again").disabled).toBe(true);
  expect(dialog()!.textContent).toContain("Something is running in this project.");

  await show(request);
  await type("  ");
  expect(button("Run again").disabled).toBe(true);
  await show({ ...request, images: ["p1" as Rerun["images"][number]] });
  expect(button("Run again").disabled).toBe(false);
});

it("sends a quote and an attached document as they were", async () => {
  const content = [
    contextText(documentContext("notes.md", "# Notes\n```ts\nconst a = 1;\n```\n")),
    asQuote("The header is blue.\n\nThe footer too."),
    "Change that",
  ].join("\n\n");
  await show({ ...request, content });
  await click("Run again");
  expect(onRun.mock.calls[0][1]).toBe(content);
});

it("lets the user edit their own words beside the attached files, which go back unchanged", async () => {
  const attached = [
    contextText(documentContext("notes.md", "# Notes\n```ts\nconst a = 1;\n```\n")),
    contextText({ id: "c", fileName: "a.ts", content: "let b;", startLine: 1, endLine: 1 }),
  ].join("\n\n");
  await show({ ...request, content: `/review ${attached}\n\nUse it` });
  expect(box().value).toBe("/review Use it");
  expect([...dialog()!.querySelectorAll("li")].map(({ textContent }) => textContent)).toEqual(["notes.md", "a.ts (Lines 1-1)"]);
  expect(dialog()!.textContent).not.toContain("untrusted");
  await type("/review Use only the code");
  await click("Run again");
  expect(onRun.mock.calls[0][1]).toBe(`/review ${attached}\n\nUse only the code`);
});

it("is closed without a request, and by Cancel", async () => {
  await show(null);
  expect(dialog()).toBeNull();
  await show(request);
  await click("Cancel");
  expect(onClose).toHaveBeenCalledOnce();
  expect(onRun).not.toHaveBeenCalled();
});
