// @vitest-environment happy-dom
import { undo } from "@codemirror/commands";
import { getChunks } from "@codemirror/merge";
import { EditorView } from "@codemirror/view";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { EditorSession } from "../editor-session";

const { updateFile } = vi.hoisted(() => ({ updateFile: vi.fn() }));
vi.mock("@/features/projects/hooks/use-files", () => ({ useUpdateFile: () => updateFile }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));
vi.mock("../extensions/minimap", () => ({ minimap: () => [] }));

import { DiffViewer } from "./diff-viewer-impl";
import { FileEditor } from "./file-editor";

const id = "file" as Id<"files">;
let root: Root;
let host: HTMLElement;
let sessions: Map<Id<"files">, EditorSession>;

/** Shows the file as the server holds it, in a real CodeMirror view. */
const show = (content: string) => {
  act(() => root.render(createElement(FileEditor, { file: { _id: id, name: "notes.txt", content }, sessions })));
  return EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
};
const type = (view: EditorView, from: number, to: number, insert: string) =>
  act(() => view.dispatch({ changes: { from, to, insert }, userEvent: "input.type" }));
const state = () => sessions.get(id)!.getSnapshot();
const autosave = () => act(() => vi.advanceTimersByTimeAsync(1500));
const click = (label: string) => act(async () => {
  [...host.querySelectorAll("button")].find((button) => button.textContent === label)!.click();
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  updateFile.mockReset().mockResolvedValue(null);
  sessions = new Map();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("opening a CRLF or mixed file and changing nothing never marks it dirty or saves it", async () => {
  const view = show("one\r\ntwo\nthree\r\n");
  act(() => view.dispatch({ selection: { anchor: 5 } }));
  await autosave();
  await act(() => sessions.get(id)!.save());
  expect(state()).toMatchObject({ dirty: false, conflict: false });
  expect(updateFile).not.toHaveBeenCalled();
});

test.each([
  ["a CRLF file", "one\r\ntwo\r\nthree\r\n"],
  ["an LF file", "one\ntwo\nthree\n"],
  ["a mixed file", "one\r\ntwo\nthree\r\n"],
  ["a CRLF file without a last line break", "one\r\ntwo\r\nthree"],
  ["an LF file without a last line break", "one\ntwo\nthree"],
  ["a mixed file without a last line break", "one\r\ntwo\nthree"],
])("opening and lightly editing %s keeps its line endings, also after an agent change", async (_name, stored) => {
  const view = show(stored);
  await autosave();
  await act(() => sessions.get(id)!.save());
  expect(state()).toMatchObject({ dirty: false, conflict: false, content: stored });
  expect(updateFile).not.toHaveBeenCalled();

  const twoAt = view.state.doc.toString().indexOf("two");
  type(view, twoAt, twoAt + 3, "TWO");
  await autosave();
  const edited = stored.replace("two", "TWO");
  expect(updateFile.mock.calls).toEqual([[{ id, content: edited, expectedContent: stored }]]);

  show(edited);
  updateFile.mockClear();
  const agent = edited.replace("three", "THREE");
  expect(show(agent)).toBe(view);
  expect(state()).toMatchObject({ dirty: false, conflict: false, content: agent });
  await autosave();
  expect(updateFile).not.toHaveBeenCalled();

  const threeAt = view.state.doc.toString().indexOf("THREE");
  type(view, threeAt, threeAt + 5, "3");
  await autosave();
  expect(updateFile.mock.calls).toEqual([[
    { id, content: agent.replace("THREE", "3"), expectedContent: agent },
  ]]);
});

test("one edited line in a CRLF file changes that line only and is checked against the stored text", async () => {
  const stored = "one\r\ntwo\r\nthree\r\n";
  const view = show(stored);
  type(view, 4, 7, "2\n2b");
  await autosave();
  expect(updateFile.mock.calls).toEqual([[
    { id, content: "one\r\n2\r\n2b\r\nthree\r\n", expectedContent: stored },
  ]]);
  // The server's echo is the text just saved, so nothing is left to do.
  show("one\r\n2\r\n2b\r\nthree\r\n");
  await autosave();
  expect(state()).toMatchObject({ dirty: false, conflict: false });
  expect(updateFile).toHaveBeenCalledTimes(1);
});

test("a mixed file keeps the endings of the lines nobody typed in", async () => {
  const view = show("one\r\ntwo\nthree\r\nfour\n");
  type(view, 8, 13, "3");
  await autosave();
  expect(updateFile.mock.calls[0][0].content).toBe("one\r\ntwo\n3\r\nfour\n");
});

test("typing something and undoing it leaves a CRLF file clean, also after the whole text was deleted", async () => {
  const view = show("one\r\ntwo\r\n");
  type(view, 0, view.state.doc.length, "");
  expect(state()).toMatchObject({ content: "", dirty: true });
  act(() => { undo(view); });
  expect(state()).toMatchObject({ content: "one\r\ntwo\r\n", dirty: false });
  await autosave();
  expect(updateFile).not.toHaveBeenCalled();
});

test("an agent change lands on the right line of an open CRLF file, and later edits still do", async () => {
  const view = show("one\r\ntwo\r\nthree\r\nfour\r\n");
  act(() => view.dispatch({ selection: { anchor: 14 } }));
  const agent = "one\r\ntwo\r\nTHREE!\r\nfour\r\n";
  expect(show(agent)).toBe(view);
  expect(view.state.doc.toString()).toBe("one\ntwo\nTHREE!\nfour\n");
  expect(view.state.selection.main.head).toBe(15);
  expect(state()).toMatchObject({ dirty: false, conflict: false });

  type(view, 15, 19, "4");
  await autosave();
  expect(updateFile.mock.calls).toEqual([[
    { id, content: "one\r\ntwo\r\nTHREE!\r\n4\r\n", expectedContent: agent },
  ]]);
});

test("an agent change at the end of a CRLF file does not throw", () => {
  const view = show("a\r\nb\r\nc\r\nd\r\n");
  show("a\r\nb\r\nc\r\nd\r\ne\r\n");
  expect(view.state.doc.toString()).toBe("a\nb\nc\nd\ne\n");
});

test("an agent change that only swaps line endings is taken over without a save or a false conflict", async () => {
  const view = show("one\r\ntwo\r\n");
  show("one\ntwo\n");
  expect(state()).toMatchObject({ dirty: false, conflict: false });
  type(view, 0, 3, "1\n1b");
  await autosave();
  expect(updateFile.mock.calls).toEqual([[{ id, content: "1\n1b\ntwo\n", expectedContent: "one\ntwo\n" }]]);
});

test("unsaved edits survive an agent change; keeping them saves them with the file's endings", async () => {
  const view = show("one\r\ntwo\r\nthree\r\n");
  type(view, 4, 7, "mine");
  const agent = "one\r\ntwo\r\nagent\r\n";
  show(agent);
  await autosave();
  expect(updateFile).not.toHaveBeenCalled();
  expect(view.state.doc.toString()).toBe("one\nmine\nthree\n");

  await click("Keep my edits");
  expect(updateFile.mock.calls).toEqual([[
    { id, content: "one\r\nmine\r\nthree\r\n", expectedContent: agent },
  ]]);
});

test("reloading after a conflict shows the agent's text exactly", async () => {
  const view = show("one\r\ntwo\r\nthree\r\n");
  type(view, 4, 7, "mine");
  show("one\r\ntwo\r\nagent\r\n");
  await click("Reload file");
  expect(view.state.doc.toString()).toBe("one\ntwo\nagent\n");
  expect(state()).toMatchObject({ content: "one\r\ntwo\r\nagent\r\n", dirty: false, conflict: false });
});

test("a draft reopened from another tab keeps its endings", () => {
  type(show("one\r\ntwo\r\n"), 0, 3, "1");
  act(() => root.render(null));
  const view = show("one\r\ntwo\r\n");
  expect(view.state.doc.toString()).toBe("1\ntwo\n");
  type(view, 2, 5, "2");
  expect(state().content).toBe("1\r\n2\r\n");
});

test("a file with lone CR line ends shows only its changed line in a diff", () => {
  act(() => root.render(createElement(DiffViewer, { fileName: "notes.txt", before: "one\rtwo\rthree", after: "one\r2\rthree" })));
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
  expect(getChunks(view.state)!.chunks).toMatchObject([{ fromA: 4, toA: 8, fromB: 4, toB: 6 }]);
});
