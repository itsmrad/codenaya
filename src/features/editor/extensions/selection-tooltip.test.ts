import { EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView, showTooltip } from "@codemirror/view";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { addContext, toast } = vi.hoisted(() => ({ addContext: vi.fn(), toast: { error: vi.fn() } }));
vi.mock("../../conversations/store/chat-drafts", () => ({ addChatContext: addContext }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/hooks/use-is-mac", () => ({ isMacPlatform: () => false }));

import { quickEditState } from "./quick-edit";
import { selectionTooltip } from "./selection-tooltip";

type FakeElement = { textContent: string; children: FakeElement[]; onclick: () => void };

/** Selects the second line of a file and clicks a button beside it. Only the DOM is faked. */
const press = (label: string, fileName: string, onComment?: (view: EditorView) => void) => {
  const view = {
    state: EditorState.create({ doc: "one\ntwo\n", extensions: [quickEditState, selectionTooltip(fileName, onComment)] }),
    dispatch(spec: TransactionSpec) {
      view.state = view.state.update(spec).state;
      for (const listener of view.state.facet(EditorView.updateListener)) {
        listener({ view } as unknown as Parameters<typeof listener>[0]);
      }
    },
  };
  view.dispatch({ selection: { anchor: 4, head: 7 } });
  const [tooltip] = view.state.facet(showTooltip).filter((entry) => entry !== null);
  const { dom } = tooltip.create(view as unknown as EditorView);
  (dom as unknown as FakeElement).children.find((child) => child.textContent === label)!.onclick();
};
const addToChat = (fileName: string) => press("Add to Chat", fileName);

beforeEach(() => {
  vi.stubGlobal("document", {
    createElement: () => {
      const children: FakeElement[] = [];
      return { textContent: "", children, appendChild: (child: FakeElement) => children.push(child) };
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test.each(["math.ts", ".env.example"])("adds the selection of %s to the chat", (fileName) => {
  addToChat(fileName);
  expect(addContext).toHaveBeenCalledExactlyOnceWith({ fileName, startLine: 2, endLine: 2, content: "two" });
  expect(toast.error).not.toHaveBeenCalled();
});

test.each([".env", ".ENV.local", "server.pem"])("skips %s and says why", (fileName) => {
  addToChat(fileName);
  expect(addContext).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledOnce();
});

test("Comment hands over the view with the selection still in it", () => {
  const onComment = vi.fn();
  press("Comment", "math.ts", onComment);
  expect(onComment.mock.calls[0][0].state.selection.main).toMatchObject({ from: 4, to: 7 });
  expect(() => press("Comment", "math.ts")).toThrow();
});
