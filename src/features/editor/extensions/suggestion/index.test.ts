import { EditorState, type TransactionSpec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetcher } from "./fetcher";
import { suggestion, suggestionState } from "./index";

vi.mock("./fetcher", () => ({
  fetcher: vi.fn(async () => "ghost"),
}));

const mockedFetcher = vi.mocked(fetcher);
const DEBOUNCE_MS = 300;

type PluginInstance = {
  update: (update: unknown) => void;
  destroy: () => void;
};

type FakeView = {
  state: EditorState;
  dispatch: (spec: TransactionSpec) => void;
};

const isDebouncePlugin = (
  extension: unknown,
): extension is { create: (view: FakeView) => PluginInstance } =>
  typeof extension === "object" &&
  extension !== null &&
  "create" in extension &&
  typeof extension.create === "function";

const plugins: PluginInstance[] = [];

const openEditor = (doc = "const total = 1;") => {
  const ext = suggestion("math.ts");
  let state = EditorState.create({ doc, extensions: ext });
  const debouncePlugin = ext[1];
  if (!isDebouncePlugin(debouncePlugin)) {
    throw new Error("suggestion() did not return the debounce plugin");
  }

  let updating = false;
  const view: FakeView = {
    get state() {
      return state;
    },
    dispatch(spec) {
      if (updating) {
        throw new Error(
          "Calls to EditorView.update are not allowed while an update is in progress",
        );
      }
      updating = true;
      try {
        const tr = state.update(spec);
        const startState = state;
        state = tr.state;
        instance.update({
          view,
          state,
          startState,
          docChanged: tr.docChanged,
          selectionSet: !startState.selection.eq(tr.state.selection),
          transactions: [tr],
        });
      } finally {
        updating = false;
      }
    },
  };

  const instance = debouncePlugin.create(view);
  plugins.push(instance);
  return view;
};

const typeAtEnd = (view: FakeView, text: string) => {
  const end = view.state.doc.length;
  view.dispatch({
    changes: { from: end, insert: text },
    selection: { anchor: end + text.length },
    userEvent: "input.type",
  });
};

const showGhostText = async (view: FakeView) => {
  typeAtEnd(view, "x");
  await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
  expect(view.state.field(suggestionState)).toBe("ghost");
};

beforeEach(() => {
  vi.stubGlobal("window", globalThis);
  vi.useFakeTimers();
  mockedFetcher.mockClear();
  mockedFetcher.mockImplementation(async () => "ghost");
});

afterEach(() => {
  for (const plugin of plugins) plugin.destroy();
  plugins.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("suggestion requests", () => {
  it("does not request on file open", async () => {
    openEditor();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(0);
  });

  it("does not request on cursor move", async () => {
    const view = openEditor();
    view.dispatch({ selection: { anchor: 0 } });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(0);
  });

  it("does not request on an outside document change", async () => {
    const view = openEditor();
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "const total = 2;" },
    });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(0);
  });

  it("requests once after typing, once the debounce elapses", async () => {
    const view = openEditor();
    typeAtEnd(view, "x");
    expect(mockedFetcher).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(1);
  });

  it("requests once after a delete", async () => {
    const view = openEditor();
    view.dispatch({
      changes: { from: view.state.doc.length - 1, to: view.state.doc.length },
      userEvent: "delete.backward",
    });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(1);
  });

  it("cancels a waiting request when the cursor moves", async () => {
    const view = openEditor();
    typeAtEnd(view, "x");
    view.dispatch({ selection: { anchor: 0 } });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(0);
  });

  it("requests once after a paste", async () => {
    const view = openEditor();
    view.dispatch({
      changes: { from: view.state.doc.length, insert: "x" },
      userEvent: "input.paste",
    });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(1);
  });

  it("does not request after undo or redo", async () => {
    const view = openEditor();
    view.dispatch({
      changes: { from: view.state.doc.length, insert: "x" },
      userEvent: "undo",
    });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    view.dispatch({
      changes: { from: view.state.doc.length - 1, to: view.state.doc.length },
      userEvent: "redo",
    });
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(0);
  });

  it("aborts an in-flight request when the cursor moves", async () => {
    let aborted = false;
    mockedFetcher.mockImplementation(
      (_payload, signal) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            resolve(null);
          });
        }),
    );

    const view = openEditor();
    typeAtEnd(view, "x");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(1);
    view.dispatch({ selection: { anchor: 0 } });
    expect(aborted).toBe(true);
  });

  it("requests again after accepting a suggestion with Tab", async () => {
    const view = openEditor();
    typeAtEnd(view, "x");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    await Promise.resolve();
    mockedFetcher.mockClear();

    const tab = view.state.facet(keymap).flat().find((binding) => binding.key === "Tab");
    expect(tab?.run?.(view as never)).toBe(true);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(1);
  });

  it("drops ghost text while typing, so Tab waits for the next reply", async () => {
    const view = openEditor("foo(a");
    mockedFetcher.mockImplementation(async () => ", b)");
    const tab = view.state.facet(keymap).flat().find((binding) => binding.key === "Tab");
    typeAtEnd(view, "a");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(view.state.field(suggestionState)).toBe(", b)");

    typeAtEnd(view, "x");
    expect(view.state.field(suggestionState)).toBeNull();
    expect(tab?.run?.(view as never)).toBe(false);
    expect(view.state.doc.toString()).toBe("foo(aax");

    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(tab?.run?.(view as never)).toBe(true);
    expect(view.state.doc.toString()).toBe("foo(aax, b)");
    expect(view.state.field(suggestionState)).toBeNull();
  });

  it("puts the cursor right after an accepted suggestion with CRLF line ends", async () => {
    const view = openEditor("");
    mockedFetcher.mockImplementation(async () => " = 1;\r\nlet y;");
    typeAtEnd(view, "x");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    const tab = view.state.facet(keymap).flat().find((binding) => binding.key === "Tab");
    expect(tab?.run?.(view as never)).toBe(true);
    expect(view.state.doc.toString()).toBe("x = 1;\nlet y;");
    expect(view.state.selection.main.head).toBe(13);
  });

  it.each([
    ["typing", (view: FakeView) => typeAtEnd(view, "y")],
    ["a cursor move", (view: FakeView) => view.dispatch({ selection: { anchor: 0 } })],
  ])("ignores a reply that arrives after %s", async (_, act) => {
    let reply: (text: string) => void = () => {};
    mockedFetcher.mockImplementationOnce(() => new Promise((resolve) => { reply = resolve; }));
    const view = openEditor();
    typeAtEnd(view, "x");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    act(view);
    reply("late");
    await vi.advanceTimersByTimeAsync(0);
    expect(view.state.field(suggestionState)).toBeNull();
  });

  it("clears ghost text on cursor move and still requests after later typing", async () => {
    const view = openEditor();
    await showGhostText(view);
    mockedFetcher.mockClear();

    view.dispatch({ selection: { anchor: 0 } });
    expect(view.state.field(suggestionState)).toBeNull();

    typeAtEnd(view, "y");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(1);
  });

  it("clears ghost text on an outside document change and still requests after later typing", async () => {
    const view = openEditor();
    await showGhostText(view);
    mockedFetcher.mockClear();

    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "const total = 2;" },
    });
    expect(view.state.field(suggestionState)).toBeNull();

    typeAtEnd(view, "y");
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(mockedFetcher).toHaveBeenCalledTimes(1);
  });
});
