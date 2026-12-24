import { EditorSelection, EditorState, type StateCommand } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { insertLink, splitFrontMatter, toggleLines, toggleMark } from "./markdown";

/** Runs `command` on `doc`, where « and » stand for the ends of the selection. */
const apply = (command: StateCommand, doc: string) => {
  const from = doc.indexOf("«");
  const to = doc.indexOf("»") - 1;
  let state = EditorState.create({ doc: doc.replace(/[«»]/g, ""), selection: EditorSelection.range(from, to) });
  command({ state, dispatch: (transaction) => { state = transaction.state; } });
  const { main } = state.selection;
  const text = state.doc.toString();
  return `${text.slice(0, main.from)}«${text.slice(main.from, main.to)}»${text.slice(main.to)}`;
};

describe("toggleMark", () => {
  it("puts the mark around the words, and takes it away again", () => {
    expect(apply(toggleMark("**"), "a «big» day")).toBe("a **«big»** day");
    expect(apply(toggleMark("**"), "a **«big»** day")).toBe("a «big» day");
    expect(apply(toggleMark("**"), "a «**big**» day")).toBe("a «big» day");
  });

  it("leaves spaces at the ends outside, where Markdown needs them", () => {
    expect(apply(toggleMark("_"), "a« big »day")).toBe("a _«big»_ day");
  });

  it("puts the cursor between the marks when nothing is selected", () => {
    expect(apply(toggleMark("**"), "a «»")).toBe("a **«»**");
  });
});

describe("toggleLines", () => {
  it("makes the selected lines a list, and leaves blank and other lines alone", () => {
    expect(apply(toggleLines("bullet"), "top\n«one\n\ntwo»\n*end*")).toBe("top\n- «one\n\n- two»\n*end*");
  });

  it("changes one kind into another, and back to plain lines", () => {
    expect(apply(toggleLines("number"), "«- one\n- [x] two»")).toBe("«1. one\n2. two»");
    expect(apply(toggleLines("bullet"), "«- one\n* two»")).toBe("«one\ntwo»");
    expect(apply(toggleLines("bullet"), "«- [ ] one»")).toBe("«- one»");
    expect(apply(toggleLines("heading"), "# Ti«»tle")).toBe("Ti«»tle");
  });

  it("keeps the indent of a line", () => {
    expect(apply(toggleLines("task"), "  o«»ne")).toBe("  - [ ] o«»ne");
  });

  it("starts a list on an empty line", () => {
    expect(apply(toggleLines("bullet"), "«»")).toBe("- «»");
  });
});

it("insertLink selects the address, to type over it", () => {
  expect(apply(insertLink, "see «here»")).toBe("see [here](«https://»)");
  expect(apply(insertLink, "«»")).toBe("[link](«https://»)");
});

it("does nothing in a file that can't be edited", () => {
  const state = EditorState.create({ doc: "text", extensions: EditorState.readOnly.of(true) });
  expect(toggleMark("**")({ state, dispatch: () => { throw new Error("edited"); } })).toBe(false);
});

describe("splitFrontMatter", () => {
  it("takes the settings block off the top", () => {
    expect(splitFrontMatter("---\ntitle: Hi\n---\n# Text")).toEqual({ frontMatter: "title: Hi", body: "# Text" });
    expect(splitFrontMatter("---\r\ntitle: Hi\r\n---\r\n# Text")).toEqual({ frontMatter: "title: Hi", body: "# Text" });
  });

  it("leaves a document that only has a line across alone", () => {
    const content = "# Text\n\n---\nmore";
    expect(splitFrontMatter(content)).toEqual({ frontMatter: null, body: content });
  });
});
