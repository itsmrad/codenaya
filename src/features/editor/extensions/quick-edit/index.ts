import { Tooltip, showTooltip, keymap, EditorView } from "@codemirror/view";
import { StateField, EditorState, StateEffect, Prec } from "@codemirror/state";
import { toast } from "sonner";

import { buttonVariants } from "@/components/ui/button";

import { fetcher } from "./fetcher";

export const showQuickEditEffect = StateEffect.define<boolean>();

let editorView: EditorView | null = null;
let currentAbortController: AbortController | null = null;

/** Closes the quick-edit widget and aborts any in-flight edit request. */
const closeQuickEdit = (view: EditorView) => {
  if (currentAbortController) {
    currentAbortController.abort();
    currentAbortController = null;
  }
  view.dispatch({
    effects: showQuickEditEffect.of(false),
  });
  view.focus();
};

export const quickEditState = StateField.define<boolean>({
  create() {
    return false;
  },

  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(showQuickEditEffect)) {
        return effect.value;
      }
    }
    if (transaction.selection) {
      const selection = transaction.state.selection.main;
      if (selection.empty) {
        return false;
      }
    }
    return value;
  }
});

const createQuickEditTooltip = (state: EditorState, fileName: string): readonly Tooltip[] => {
  const selection = state.selection.main;

  if (selection.empty) {
    return [];
  }

  const isQuickEditActive = state.field(quickEditState);
  if (!isQuickEditActive) {
    return [];
  }

  return [
    {
      pos: selection.to,
      above: false,
      strictSide: false,
      create() {
        const dom = document.createElement("div");
        dom.className =
          "bg-popover text-popover-foreground z-50 rounded-sm border border-input p-2 shadow-md flex flex-col gap-2 text-sm";

        const form = document.createElement("form");
        form.className = "flex flex-col gap-2";

        const input = document.createElement("input");
        input.type = "text";
        input.placeholder = "Edit selected code";
        input.className =
          "h-8 w-100 rounded-md border border-input bg-transparent px-2 py-1 font-sans outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] dark:bg-input/30";
        input.autofocus = true;
        input.onkeydown = (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            if (editorView) closeQuickEdit(editorView);
          }
        };

        const buttonContainer = document.createElement("div");
        buttonContainer.className = "flex items-center justify-between gap-2";

        const cancelButton = document.createElement("button");
        cancelButton.type = "button";
        cancelButton.textContent = "Cancel";
        cancelButton.className = `font-sans ${buttonVariants({ variant: "ghost", size: "sm" })}`;
        cancelButton.onclick = () => {
          if (editorView) closeQuickEdit(editorView);
        }

        const submitButton = document.createElement("button");
        submitButton.type = "submit";
        submitButton.textContent = "Submit";
        submitButton.className = `font-sans ${buttonVariants({ size: "sm" })}`;
        submitButton.disabled = true;
        input.oninput = () => {
          if (!currentAbortController) {
            submitButton.disabled = !input.value.trim();
          }
        };

        form.onsubmit = async (e) => {
          e.preventDefault();

          // `editorView` follows the open file, so keep the one this edit is for.
          const view = editorView;
          if (!view) return;

          const instruction = input.value.trim();
          if (!instruction) return;

          const { doc, selection: { main: selection } } = view.state;
          const selectedCode = doc.sliceString(selection.from, selection.to);
          const fullCode = doc.toString();

          submitButton.disabled = true;
          submitButton.textContent = "Editing...";

          const abortController = new AbortController();
          currentAbortController = abortController;
          const editedCode = await fetcher(
            {
              fileName,
              selectedCode,
              fullCode,
              instruction,
            },
            abortController.signal
          );

          if (editedCode && view.dom.isConnected && view.state.doc.eq(doc)) {
            view.dispatch({
              changes: {
                from: selection.from,
                to: selection.to,
                insert: editedCode,
              },
              selection: { anchor: selection.from + editedCode.length },
              effects: showQuickEditEffect.of(false),
            });
          } else {
            if (editedCode) {
              toast.info("The file was closed or changed, so the edit was not applied.");
            }
            submitButton.disabled = !input.value.trim();
            submitButton.textContent = "Submit";
          }

          if (currentAbortController === abortController) currentAbortController = null;
        };

        buttonContainer.appendChild(cancelButton);
        buttonContainer.appendChild(submitButton);

        form.appendChild(input);
        form.appendChild(buttonContainer);

        dom.appendChild(form);

        setTimeout(() => {
          input.focus();
        }, 0);

        return { dom };
      },
    },
  ];
};

const quickEditTooltipField = (fileName: string) => StateField.define<readonly Tooltip[]>({
  create(state) {
    return createQuickEditTooltip(state, fileName);
  },

  update(tooltips, transaction) {
    if (transaction.docChanged || transaction.selection) {
      return createQuickEditTooltip(transaction.state, fileName);
    }
    for (const effect of transaction.effects) {
      if (effect.is(showQuickEditEffect)) {
        return createQuickEditTooltip(transaction.state, fileName);
      }
    }
    return tooltips;
  },
  provide: (field) => showTooltip.computeN(
    [field],
    (state) => state.field(field),
  ),
});

const quickEditKeymap = Prec.high(keymap.of([
  {
    key: "Escape",
    run: (view) => {
      if (!view.state.field(quickEditState)) {
        return false;
      }
      closeQuickEdit(view);
      return true;
    },
  },
  {
    key: "Mod-k",
    run: (view) => {
      const selection = view.state.selection.main;
      if (selection.empty) {
        return false;
      }

      view.dispatch({
        effects: showQuickEditEffect.of(true),
      });
      return true;
    },
  },
]));

const captureViewExtension = EditorView.updateListener.of((update) => {
  editorView = update.view;
});

export const quickEdit = (fileName: string) => [
  quickEditState,
  quickEditTooltipField(fileName),
  quickEditKeymap,
  captureViewExtension,
];
