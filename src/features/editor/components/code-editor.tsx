import { useEffect, useMemo, useRef, useState } from "react"
import { EditorView, keymap } from "@codemirror/view";
import { Annotation, Compartment, EditorState, Transaction } from "@codemirror/state";
import { useTheme } from "next-themes";
import { indentWithTab } from "@codemirror/commands";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";

import { minimap } from "../extensions/minimap";
import { customTheme, darkTheme, lightTheme } from "../extensions/theme";
import { getLanguageExtension } from "../extensions/language-extension";
import { customSetup } from "../extensions/custom-setup";
import { suggestion } from "../extensions/suggestion";
import { quickEdit } from "../extensions/quick-edit";
import { selectionTooltip } from "../extensions/selection-tooltip";
import { type LineRange, selectedLines } from "../line-comments";
import { applyChanges, lineEnding, toLf } from "../line-endings";

// Below this width the minimap takes too much of the code area.
const MINIMAP_MIN_EDITOR_WIDTH = 600;
/** Marks accepted content and carries its raw text, line endings included. */
const externalContent = Annotation.define<string>();

export const editorTheme = (resolvedTheme?: string) =>
  resolvedTheme === "light" ? lightTheme : darkTheme;

interface Props {
  fileName: string;
  initialValue?: string;
  onChange?: (value: string, previousValue: string) => void;
  /** Opens a comment on the selected lines of `content`. */
  onComment?: (content: string, lines: LineRange) => void;
  /** The editor once it is there, for a toolbar outside it; null when it goes away. */
  onView?: (view: EditorView | null) => void;
  /** Viewing only (a share link, #260): no edits and no AI actions, which act on the viewer's own project. */
  readOnly?: boolean;
}

export const CodeEditor = ({ 
  fileName, 
  initialValue = "",
  onChange,
  onComment,
  onView,
  readOnly = false,
}: Props) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // The file text the view shows, with the file's own line endings; CodeMirror's document has only LF.
  const rawRef = useRef(initialValue);
  const eolRef = useRef("\n");
  const onChangeRef = useRef(onChange);
  const onCommentRef = useRef(onComment);
  const onViewRef = useRef(onView);
  const [themeCompartment] = useState(() => new Compartment());
  const { resolvedTheme } = useTheme();

  const languageExtension = useMemo(() => {
    return getLanguageExtension(fileName)
  }, [fileName])

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  useEffect(() => { onCommentRef.current = onComment; }, [onComment]);
  useEffect(() => { onViewRef.current = onView; }, [onView]);

  useEffect(() => {
    if (!editorRef.current) return;

    rawRef.current = initialValue;
    eolRef.current = lineEnding(initialValue);
    const comment = onCommentRef.current && ((target: EditorView) =>
      onCommentRef.current?.(target.state.doc.toString(), selectedLines(target.state)));
    const view = new EditorView({
      doc: initialValue,
      parent: editorRef.current,
      extensions: [
        themeCompartment.of(editorTheme(resolvedTheme)),
        customTheme,
        customSetup,
        languageExtension,
        readOnly
          ? EditorState.readOnly.of(true)
          : [suggestion(fileName), quickEdit(fileName), selectionTooltip(fileName, comment), keymap.of([indentWithTab])],
        minimap(),
        indentationMarkers(),
        EditorView.contentAttributes.of({ "aria-label": `Editor: ${fileName}` }),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const previous = rawRef.current;
          for (const tr of update.transactions) {
            rawRef.current = tr.annotation(externalContent) ?? applyChanges(rawRef.current, tr.changes, eolRef.current);
          }
          if (update.transactions.some((tr) => tr.docChanged && tr.annotation(externalContent) === undefined)) {
            onChangeRef.current?.(rawRef.current, previous);
          }
        })
      ],
    });

    viewRef.current = view;
    onViewRef.current?.(view);

    return () => {
      view.destroy();
      viewRef.current = null;
      onViewRef.current?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialValue and resolvedTheme only seed the new view
  }, [languageExtension]);

  // The caller retains dirty drafts; only accepted content reaches this prop (#581).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (rawRef.current === initialValue) return;
    const before = toLf(rawRef.current);
    const next = toLf(initialValue);
    eolRef.current = lineEnding(initialValue);
    if (before === next) {
      // Only line endings changed, which the document does not hold.
      rawRef.current = initialValue;
      return;
    }
    let from = 0;
    let end = before.length;
    let nextEnd = next.length;
    while (from < end && from < nextEnd && before[from] === next[from]) from++;
    while (end > from && nextEnd > from && before[end - 1] === next[nextEnd - 1]) {
      end--;
      nextEnd--;
    }
    view.dispatch({
      changes: { from, to: end, insert: next.slice(from, nextEnd) },
      annotations: [externalContent.of(initialValue), Transaction.addToHistory.of(false)],
    });
  }, [initialValue]);

  // Re-theme the open editor when the app theme changes, without recreating it.
  useEffect(() => {
    viewRef.current?.dispatch({
      effects: themeCompartment.reconfigure(editorTheme(resolvedTheme)),
    });
  }, [resolvedTheme, themeCompartment]);

  // Hide the minimap on narrow editors. A ResizeObserver rather than a CSS
  // container query, because container queries would make this element the
  // containing block for CodeMirror's fixed-position tooltips.
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      el.toggleAttribute(
        "data-narrow",
        entry.contentRect.width < MINIMAP_MIN_EDITOR_WIDTH,
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    // `isolate` keeps CodeMirror's z-index 500 tooltips (quick edit, selection
    // actions) inside the editor's stacking context, so dialogs and popovers
    // stack above them. `!` because CodeMirror's unlayered styles beat Tailwind's.
    <div
      ref={editorRef}
      className="isolate size-full bg-background data-narrow:[&_.cm-minimap-gutter]:hidden!"
    />
  );
};
