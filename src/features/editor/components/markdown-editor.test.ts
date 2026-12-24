// @vitest-environment happy-dom
import { EditorView } from "@codemirror/view";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { EditorSession } from "../editor-session";

const { updateFile } = vi.hoisted(() => ({ updateFile: vi.fn() }));
vi.mock("@/features/projects/hooks/use-files", () => ({ useUpdateFile: () => updateFile }));
vi.mock("@/features/skills/components/skill-markdown", () => ({
  SkillMarkdown: ({ children }: { children: string }) => createElement("div", { "data-formatted": "" }, children),
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));
vi.mock("../extensions/minimap", () => ({ minimap: () => [] }));

import { MarkdownEditor } from "./markdown-editor";

const id = "file" as Id<"files">;
let root: Root;
let host: HTMLElement;
let sessions: Map<Id<"files">, EditorSession>;

/** Shows the file as the server holds it. */
const show = (content: string) =>
  act(async () => root.render(createElement(MarkdownEditor, { file: { _id: id, name: "README.md", content }, sessions })));
const formatted = () => host.querySelector("[data-formatted]")?.textContent;
const editor = () => EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((el) => (el.getAttribute("aria-label") ?? el.textContent) === label);
const click = (label: string) => act(async () => button(label)!.click());
const save = () => act(async () => { await sessions.get(id)!.save(); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  updateFile.mockReset().mockResolvedValue(null);
  sessions = new Map();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  for (const session of sessions.values()) session.cancel();
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test("opens formatted, with the settings block apart, and saves nothing by looking", async () => {
  await show("---\ntitle: Hi\n---\n# Welcome");
  expect(formatted()).toBe("# Welcome");
  expect(host.querySelector("pre")?.textContent).toBe("title: Hi");

  await click("Edit text");
  await click("Show formatted");
  await save();
  expect(updateFile).not.toHaveBeenCalled();
});

test("a toolbar button changes only the selected words, whatever the rest looks like", async () => {
  const content = "Title\r\n=====\r\n\r\n* one\r\n+ two\n\nbig   words  \r\n";
  await show(content);
  await click("Edit text");
  const from = editor().state.doc.toString().indexOf("big");
  await act(async () => editor().dispatch({ selection: { anchor: from, head: from + 3 } }));
  await click("Bold");
  await save();

  expect(updateFile).toHaveBeenCalledWith({
    id, content: content.replace("big", "**big**"), expectedContent: content,
  });
});

test("the formatted view shows edits that are not saved yet", async () => {
  await show("one");
  await click("Edit text");
  await act(async () => editor().dispatch({ changes: { from: 3, insert: " two" }, userEvent: "input.type" }));
  await click("Show formatted");

  expect(formatted()).toBe("one two");
});

test("an empty document opens ready to write", async () => {
  await show("");

  expect(formatted()).toBeUndefined();
  expect(button("Bulleted list")!.disabled).toBe(false);
});

test("a change made elsewhere shows in the formatted view, and a conflict brings the text and its choices", async () => {
  await show("old");
  await show("newer");
  expect(formatted()).toBe("newer");

  await act(async () => sessions.get(id)!.edit("mine"));
  await show("theirs");
  expect(formatted()).toBeUndefined();
  expect(host.querySelector("[role=alert]")).not.toBeNull();
  expect(button("Keep my edits")).toBeDefined();
  expect(button("Show formatted")).toBeUndefined();
});
