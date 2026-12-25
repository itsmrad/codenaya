import { Tooltip, showTooltip, EditorView, keymap } from "@codemirror/view";
import { StateField, EditorState } from "@codemirror/state";
import { toast } from "sonner";
import { showQuickEditEffect, quickEditState } from "./quick-edit";
import { addChatContext } from "../../conversations/store/chat-drafts";
import { isMacPlatform } from "@/lib/hooks/use-is-mac";
import { isSecretPath } from "../../../../convex/secretFiles";

let editorView: EditorView | null = null;

const createTooltipForSelection = (
  state: EditorState,
  fileName: string,
  onComment?: (view: EditorView) => void,
): readonly Tooltip[] => {
  const selection = state.selection.main;

  if (selection.empty) {
    return [];
  }

  const isQuickEditActive = state.field(quickEditState);
  if (isQuickEditActive) {
    return [];
  }

  return [
    {
      pos: selection.to,
      above: false,
      strictSide: false,
      create(view) {
        const dom = document.createElement("div");
        dom.className =
          "bg-popover text-popover-foreground z-50 rounded-sm border border-input p-1 shadow-md flex items-center gap-2 text-sm";

        const addToChatButton = document.createElement("button");
        addToChatButton.textContent = "Add to Chat";
        addToChatButton.className =
            "font-sans p-1 px-2 hover:bg-foreground/10 rounded-sm";
        addToChatButton.onclick = () => {
          // The same files autocomplete skips.
          if (isSecretPath(fileName)) {
            toast.error("Files that hold secrets can't be added to chat.");
            return;
          }
          if (editorView) {
            const startLine = editorView.state.doc.lineAt(selection.from).number;
            const endLine = editorView.state.doc.lineAt(selection.to).number;
            const selectedText = editorView.state.doc.sliceString(selection.from, selection.to);
            addChatContext({
              fileName,
              startLine,
              endLine,
              content: selectedText
            });
            editorView.dispatch({
              selection: { anchor: selection.from },
            });
          }
        };
        
        const quickEditButton = document.createElement("button");
        quickEditButton.className =
          "font-sans p-1 px-2 hover:bg-foreground/10 rounded-sm flex items-center gap-1";

        const quickEditButtonText = document.createElement("span");
        quickEditButtonText.textContent = "Quick Edit";

        const quickEditButtonShortcut = document.createElement("span");
        quickEditButtonShortcut.textContent = isMacPlatform() ? "⌘K" : "Ctrl+K";
        quickEditButtonShortcut.className = "text-sm opacity-60";

        quickEditButton.appendChild(quickEditButtonText);
        quickEditButton.appendChild(quickEditButtonShortcut);

        quickEditButton.onclick = () => {
          if (editorView) {
            editorView.dispatch({
              effects: showQuickEditEffect.of(true),
            });
          }
        };

        dom.appendChild(addToChatButton);
        if (onComment) {
          const commentButton = document.createElement("button");
          commentButton.textContent = "Comment";
          commentButton.className = addToChatButton.className;
          commentButton.onclick = () => onComment(view);
          dom.appendChild(commentButton);
        }
        dom.appendChild(quickEditButton);

        return { dom };
      },
    }
  ]
}

const selectionTooltipField = (fileName: string, onComment?: (view: EditorView) => void) => StateField.define<readonly Tooltip[]>({
  create(state) {
    return createTooltipForSelection(state, fileName, onComment);
  },

  update(tooltips, transaction) {
    if (transaction.docChanged || transaction.selection) {
      return createTooltipForSelection(transaction.state, fileName, onComment);
    }
    for (const effect of transaction.effects) {
      if (effect.is(showQuickEditEffect)) {
        return createTooltipForSelection(transaction.state, fileName, onComment);
      }
    }
    return tooltips;
  },

  provide: (field) => showTooltip.computeN(
    [field],
    (state) => state.field(field),
  ),
});

const captureViewExtension = EditorView.updateListener.of((update) => {
  editorView = update.view;
});

/** `onComment` opens a comment on the selected lines; without it there is no such button. */
export const selectionTooltip = (fileName: string, onComment?: (view: EditorView) => void) => [
  selectionTooltipField(fileName, onComment),
  captureViewExtension,
  onComment ? keymap.of([{ key: "Mod-j", run: (view) => { onComment(view); return true; } }]) : [],
];