import { EditorSelection, type EditorState, type StateCommand, type TransactionSpec } from "@codemirror/state";

/**
 * The formatting toolbar of a Markdown file. Each command is an ordinary edit
 * of the lines it is used on: the file is never read into a document and
 * written back, so nothing else in it changes.
 */

const run = (change: (state: EditorState) => TransactionSpec | null): StateCommand =>
  ({ state, dispatch }) => {
    const spec = change(state);
    if (!spec || state.readOnly) return false;
    dispatch(state.update(spec, { scrollIntoView: true, userEvent: "input" }));
    return true;
  };

/** Puts `mark` around each selection, or takes it away when it is there. */
export const toggleMark = (mark: string): StateCommand =>
  run((state) =>
    state.changeByRange((range) => {
      const size = mark.length;
      const text = state.sliceDoc(range.from, range.to);
      // Markdown ignores a mark that has a space on its inner side.
      const words = text.trim() !== "";
      const from = words ? range.from + text.length - text.trimStart().length : range.from;
      const to = words ? range.to - text.length + text.trimEnd().length : range.to;
      if (state.sliceDoc(Math.max(0, from - size), from) === mark && state.sliceDoc(to, to + size) === mark) {
        return {
          changes: [{ from: from - size, to: from }, { from: to, to: to + size }],
          range: EditorSelection.range(from - size, to - size),
        };
      }
      const inner = state.sliceDoc(from, to);
      if (inner.length >= 2 * size && inner.startsWith(mark) && inner.endsWith(mark)) {
        return {
          changes: [{ from, to: from + size }, { from: to - size, to }],
          range: EditorSelection.range(from, to - 2 * size),
        };
      }
      return {
        changes: [{ from, insert: mark }, { from: to, insert: mark }],
        range: EditorSelection.range(from + size, to + size),
      };
    }));

export type LineKind = "heading" | "bullet" | "number" | "task" | "quote";

/** How a line of each kind starts. A task is also a bullet, so it is matched first. */
const LINE_START: Record<LineKind, RegExp> = {
  task: /^[-*+] \[[ xX]\] /,
  bullet: /^[-*+] (?!\[[ xX]\] )/,
  number: /^\d+[.)] /,
  heading: /^#{1,6} /,
  quote: /^> ?/,
};

const PREFIX: Record<LineKind, (position: number) => string> = {
  task: () => "- [ ] ",
  bullet: () => "- ",
  number: (position) => `${position}. `,
  heading: () => "## ",
  quote: () => "> ",
};

/** Makes the selected lines `kind`, in place of what they were, or plain lines when all of them are that already. */
export const toggleLines = (kind: LineKind): StateCommand =>
  run((state) => {
    const selected = new Set<number>();
    for (const { from, to } of state.selection.ranges) {
      const last = state.doc.lineAt(to).number;
      for (let line = state.doc.lineAt(from).number; line <= last; line++) selected.add(line);
    }
    const all = [...selected].sort((a, b) => a - b).map((number) => state.doc.line(number));
    // Blank lines between paragraphs stay blank; on a blank line alone, a list can start.
    const lines = all.length > 1 ? all.filter(({ text }) => text.trim() !== "") : all;
    const starts = lines.map(({ from, text }) => {
      const indent = text.length - text.trimStart().length;
      const rest = text.slice(indent);
      const current = Object.values(LINE_START).map((pattern) => pattern.exec(rest)?.[0]).find(Boolean) ?? "";
      return { from: from + indent, current, same: LINE_START[kind].test(rest) };
    });
    if (starts.length === 0) return null;
    const remove = starts.every(({ same }) => same);
    const changes = state.changes(
      starts.map(({ from, current }, index) => ({
        from,
        to: from + current.length,
        insert: remove ? "" : PREFIX[kind](index + 1),
      })),
    );
    // Assoc 1 keeps the cursor behind a prefix added right at it.
    return { changes, selection: state.selection.map(changes, 1) };
  });

const LINK_ADDRESS = "https://";

/** Makes the selection a link and puts the cursor where its address goes. */
export const insertLink: StateCommand = run((state) =>
  state.changeByRange((range) => {
    const text = state.sliceDoc(range.from, range.to) || "link";
    const address = range.from + text.length + 3;
    return {
      changes: { from: range.from, to: range.to, insert: `[${text}](${LINK_ADDRESS})` },
      range: EditorSelection.range(address, address + LINK_ADDRESS.length),
    };
  }));

/** The settings block some documents start with, apart from the text: Markdown would show it as a heading. */
export function splitFrontMatter(content: string) {
  const block = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
  return block ? { frontMatter: block[1], body: content.slice(block[0].length) } : { frontMatter: null, body: content };
}
