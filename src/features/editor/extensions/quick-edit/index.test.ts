import { EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView, showTooltip } from "@codemirror/view";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { fetcher, toast } = vi.hoisted(() => ({ fetcher: vi.fn(), toast: { info: vi.fn() } }));
vi.mock("./fetcher", () => ({ fetcher }));
vi.mock("sonner", () => ({ toast }));

import { quickEdit, showQuickEditEffect } from ".";

type FakeElement = {
  tag: string;
  value: string;
  children: FakeElement[];
  appendChild: (child: FakeElement) => void;
  focus: () => void;
  onsubmit: (event: { preventDefault: () => void }) => Promise<void>;
};

/** An open editor with real CodeMirror state; only the DOM is faked. */
const openEditor = (doc: string) => {
  const view = {
    state: EditorState.create({ doc, extensions: quickEdit("math.ts") }),
    dom: { isConnected: true },
    dispatch(spec: TransactionSpec) {
      view.state = view.state.update(spec).state;
      for (const listener of view.state.facet(EditorView.updateListener)) {
        listener({ view } as unknown as Parameters<typeof listener>[0]);
      }
    },
  };
  // Any update makes this the current editor, as opening a file does.
  view.dispatch({});
  return view;
};

/** Selects the range, opens the widget and submits it; the reply stays pending. */
const submit = (view: ReturnType<typeof openEditor>, from: number, to: number) => {
  view.dispatch({ selection: { anchor: from, head: to }, effects: showQuickEditEffect.of(true) });
  const [tooltip] = view.state.facet(showTooltip).filter((entry) => entry !== null);
  const { dom } = tooltip.create(view as unknown as EditorView);
  const [form] = (dom as unknown as FakeElement).children;
  form.children.find((child) => child.tag === "input")!.value = "Rename it";

  let reply!: (code: string | null) => void;
  fetcher.mockReturnValueOnce(new Promise((resolve) => { reply = resolve; }));
  const done = form.onsubmit({ preventDefault: () => {} });
  return async (code: string | null) => {
    reply(code);
    await done;
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", {
    createElement: (tag: string) => {
      const children: FakeElement[] = [];
      return { tag, value: "", children, appendChild: (child: FakeElement) => children.push(child), focus() {} };
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("applies the edit to the selection it was asked for", async () => {
  const view = openEditor("const a = 1;");
  const reply = submit(view, 6, 7);

  await reply("total");

  expect(view.state.doc.toString()).toBe("const total = 1;");
  expect(toast.info).not.toHaveBeenCalled();
});

test("a reply with CRLF line ends puts the cursor right after the edit", async () => {
  const view = openEditor("const a = 1;");
  const reply = submit(view, 0, 12);

  await reply("const a = 1;\r\nconst b = 2;");

  expect(view.state.doc.toString()).toBe("const a = 1;\nconst b = 2;");
  expect(view.state.selection.main.head).toBe(25);
});

test("drops the edit when another file was opened before the reply", async () => {
  const first = openEditor("const a = 1;");
  const reply = submit(first, 6, 7);
  first.dom.isConnected = false;
  const second = openEditor("a different file");

  await reply("total");

  expect(second.state.doc.toString()).toBe("a different file");
  expect(first.state.doc.toString()).toBe("const a = 1;");
  expect(toast.info).toHaveBeenCalledOnce();
});

test("drops the edit when the text changed before the reply", async () => {
  const view = openEditor("const a = 1;");
  const reply = submit(view, 6, 7);
  view.dispatch({ changes: { from: 0, insert: "// note\n" } });

  await reply("total");

  expect(view.state.doc.toString()).toBe("// note\nconst a = 1;");
  expect(toast.info).toHaveBeenCalledOnce();
});

test("a failed or cancelled request shows no extra message", async () => {
  const view = openEditor("const a = 1;");
  const reply = submit(view, 6, 7);
  view.dispatch({ changes: { from: 0, insert: "// note\n" } });

  await reply(null);

  expect(toast.info).not.toHaveBeenCalled();
});

test("a late reply leaves the next file's request cancellable", async () => {
  const first = openEditor("const a = 1;");
  const firstReply = submit(first, 6, 7);
  first.dom.isConnected = false;
  const second = openEditor("const b = 2;");
  const secondReply = submit(second, 6, 7);
  await firstReply("total");

  const signal = fetcher.mock.calls[1][1] as AbortSignal;
  const [tooltip] = second.state.facet(showTooltip).filter((entry) => entry !== null);
  const { dom } = tooltip.create(second as unknown as EditorView);
  const buttons = (dom as unknown as FakeElement).children[0].children[1].children;
  Object.assign(second, { focus() {} });
  (buttons[0] as unknown as { onclick: () => void }).onclick();

  expect(signal.aborted).toBe(true);
  await secondReply(null);
});

/** The open tooltip, and the widget parts CodeMirror would show for it. */
const widgetOf = (view: ReturnType<typeof openEditor>) => {
  const [tooltip] = view.state.facet(showTooltip).filter((entry) => entry !== null);
  const { dom } = tooltip.create(view as unknown as EditorView);
  const [input, buttons] = (dom as unknown as FakeElement).children[0].children;
  const submitButton = buttons.children[1] as FakeElement & { disabled: boolean; textContent: string };
  return { create: tooltip.create, input: input as FakeElement & { oninput: () => void }, submitButton };
};

test("keeps the widget and its instruction when the text or selection changes while waiting", async () => {
  const view = openEditor("const a = 1;");
  const reply = submit(view, 6, 7);
  const before = widgetOf(view);

  view.dispatch({ changes: { from: 0, insert: "// note\n" } });
  view.dispatch({ selection: { anchor: 0, head: 2 } });
  // CodeMirror reuses the DOM only for the same `create`.
  expect(widgetOf(view).create).toBe(before.create);

  // A click elsewhere closes the widget; reopening shows the same request.
  view.dispatch({ selection: { anchor: 0 } });
  view.dispatch({ selection: { anchor: 0, head: 2 }, effects: showQuickEditEffect.of(true) });
  const after = widgetOf(view);
  expect(after.input.value).toBe("Rename it");
  expect(after.submitButton).toMatchObject({ disabled: true, textContent: "Editing..." });

  await reply("total");

  expect(after.input.value).toBe("Rename it");
  expect(after.submitButton).toMatchObject({ disabled: false, textContent: "Submit" });
});

test("one file's pending request leaves another file's Submit usable", async () => {
  const first = openEditor("const a = 1;");
  const firstReply = submit(first, 6, 7);
  first.dom.isConnected = false;
  const second = openEditor("const b = 2;");
  second.dispatch({ selection: { anchor: 6, head: 7 }, effects: showQuickEditEffect.of(true) });
  const { input, submitButton } = widgetOf(second);

  input.value = "Rename it";
  input.oninput();

  expect(submitButton.disabled).toBe(false);
  await firstReply(null);
});
