"use client";

import { useEffect, useRef } from "react";
import { unifiedMergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { useTheme } from "next-themes";

import { getLanguageExtension } from "../extensions/language-extension";
import { customTheme } from "../extensions/theme";
import { type LineRange, selectedLines } from "../line-comments";
import { toLf } from "../line-endings";
import { editorTheme } from "./code-editor";

interface Props {
  fileName: string;
  before: string;
  after: string;
  /** The lines selected in `after`: the first line at the start. */
  onSelectLines?: (lines: LineRange) => void;
}

/** Read-only unified diff of one file, styled like the code editor (#225). */
export const DiffViewer = ({ fileName, before, after, onSelectLines }: Props) => {
  const ref = useRef<HTMLDivElement>(null);
  const { resolvedTheme } = useTheme();
  const onSelectRef = useRef(onSelectLines);
  useEffect(() => { onSelectRef.current = onSelectLines; }, [onSelectLines]);

  useEffect(() => {
    if (!ref.current) return;
    const view = new EditorView({
      doc: after,
      parent: ref.current,
      extensions: [
        editorTheme(resolvedTheme),
        customTheme,
        lineNumbers(),
        getLanguageExtension(fileName),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        // The merge view splits a string at CRLF and LF only, the document at a lone CR too.
        unifiedMergeView({ original: toLf(before), mergeControls: false, collapseUnchanged: {} }),
        EditorView.updateListener.of((update) => {
          if (update.selectionSet) onSelectRef.current?.(selectedLines(update.state));
        }),
        EditorView.contentAttributes.of({ "aria-label": `Changes to ${fileName}` }),
      ],
    });
    onSelectRef.current?.(selectedLines(view.state));
    return () => view.destroy();
  }, [fileName, before, after, resolvedTheme]);

  return <div ref={ref} data-slot="diff-viewer" className="isolate size-full bg-background" />;
};
