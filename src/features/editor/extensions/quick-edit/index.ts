import { Tooltip, showTooltip, keymap, EditorView } from "@codemirror/view";
import { StateField, EditorState, StateEffect, Prec } from "@codemirror/state";
import { toast } from "sonner";

import { buttonVariants } from "@/components/ui/button";

import { fetcher } from "./fetcher";

export const showQuickEditEffect = StateEffect.define<boolean>();

// Both belong to one editor: another file's request must not block or lose this one.
const widgets = new WeakMap<EditorView, { dom: HTMLElement; input: HTMLInputElement }>();
const requests = new WeakMap<EditorView, AbortController>();

/** Closes the quick-edit widget and aborts any in-flight edit request. */
const closeQuickEdit = (view: EditorView) => {
  requests.get(view)?.abort();
  requests.delete(view);
  widgets.delete(view);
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

const createWidget = (view: EditorView, fileName: string) => {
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
      closeQuickEdit(view);
    }
  };

  const buttonContainer = document.createElement("div");
  buttonContainer.className = "flex items-center justify-between gap-2";

  const cancelButton = document.createElement("button");
  cancelButton.type = "button";
  cancelButton.textContent = "Cancel";
  cancelButton.className = `font-sans ${buttonVariants({ variant: "ghost", size: "sm" })}`;
  cancelButton.onclick = () => {
    closeQuickEdit(view);
  }

  const submitButton = document.createElement("button");
  submitButton.type = "submit";
  submitButton.textContent = "Submit";
  submitButton.className = `font-sans ${buttonVariants({ size: "sm" })}`;
  submitButton.disabled = true;
  input.oninput = () => {
    if (!requests.has(view)) {
      submitButton.disabled = !input.value.trim();
    }
  };

  form.onsubmit = async (e) => {
    e.preventDefault();

    const instruction = input.value.trim();
    if (!instruction) return;

    const { doc, selection: { main: selection } } = view.state;
    const selectedCode = doc.sliceString(selection.from, selection.to);
    const fullCode = doc.toString();

    submitButton.disabled = true;
    submitButton.textContent = "Editing...";

    const abortController = new AbortController();
    requests.set(view, abortController);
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
      widgets.delete(view);
      const insert = view.state.toText(editedCode); // Counts a CRLF in the reply as one character
      view.dispatch({
        changes: {
          from: selection.from,
          to: selection.to,
          insert,
        },
        selection: { anchor: selection.from + insert.length },
        effects: showQuickEditEffect.of(false),
      });
    } else {
      if (editedCode) {
        toast.info("The file was closed or changed, so the edit was not applied.");
      }
      submitButton.disabled = !input.value.trim();
      submitButton.textContent = "Submit";
    }

    if (requests.get(view) === abortController) requests.delete(view);
  };

  buttonContainer.appendChild(cancelButton);
  buttonContainer.appendChild(submitButton);

  form.appendChild(input);
  form.appendChild(buttonContainer);

  dom.appendChild(form);

  return { dom, input };
};

const createQuickEditTooltip = (state: EditorState, create: Tooltip["create"]): readonly Tooltip[] => {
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
      create,
    },
  ];
};

const quickEditTooltipField = (fileName: string) => {
  // CodeMirror keeps a tooltip's DOM only while `create` is the same function,
  // so a new one per transaction would drop the typed instruction.
  const create = (view: EditorView) => {
    let widget = widgets.get(view);
    if (!widget) widgets.set(view, (widget = createWidget(view, fileName)));
    const { dom, input } = widget;
    setTimeout(() => {
      input.focus();
    }, 0);
    return { dom };
  };

  return StateField.define<readonly Tooltip[]>({
    create(state) {
      return createQuickEditTooltip(state, create);
    },

    update(tooltips, transaction) {
      if (transaction.docChanged || transaction.selection) {
        return createQuickEditTooltip(transaction.state, create);
      }
      for (const effect of transaction.effects) {
        if (effect.is(showQuickEditEffect)) {
          return createQuickEditTooltip(transaction.state, create);
        }
      }
      return tooltips;
    },
    provide: (field) => showTooltip.computeN(
      [field],
      (state) => state.field(field),
    ),
  });
};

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
      // An open widget is kept as it is, so give it the focus back.
      widgets.get(view)?.input.focus();
      return true;
    },
  },
]));

export const quickEdit = (fileName: string) => [
  quickEditState,
  quickEditTooltipField(fileName),
  quickEditKeymap,
];
