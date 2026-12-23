import { EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView, showTooltip } from "@codemirror/view";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { addContext, toast } = vi.hoisted(() => ({ addContext: vi.fn(), toast: { error: vi.fn() } }));
vi.mock("../../conversations/store/use-chat-store", () => ({ useChatStore: { getState: () => ({ addContext }) } }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/hooks/use-is-mac", () => ({ isMacPlatform: () => false }));

import { quickEditState } from "./quick-edit";
import { selectionTooltip } from "./selection-tooltip";

type FakeElement = { textContent: string; children: FakeElement[]; onclick: () => void };

/** Selects the second line of a file and clicks "Add to Chat". Only the DOM is faked. */
const addToChat = (fileName: string) => {
  const view = {
    state: EditorState.create({ doc: "one\ntwo\n", extensions: [quickEditState, selectionTooltip(fileName)] }),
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
  (dom as unknown as FakeElement).children.find((child) => child.textContent === "Add to Chat")!.onclick();
};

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
