// @vitest-environment happy-dom
import { act, createElement as h, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "./alert-dialog";
import { CommandDialog } from "./command";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "./sheet";

let host: HTMLElement;
let root: Root;
/** Opens or closes a popup of the page under test. */
let setOpen: (name: string, open: boolean) => void;

/** Lets portals mount and Radix's focus timers run. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const element = (name: string) => document.querySelector<HTMLElement>(`[data-name="${name}"]`)!;
/** A click by keyboard: focus first. */
const press = async (name: string) => {
  await act(async () => {
    element(name).focus();
    element(name).click();
  });
  await settle();
};
const key = async (name: string, pressed: string) => {
  await act(async () => {
    element(name).focus();
    element(name).dispatchEvent(new KeyboardEvent("keydown", { key: pressed, bubbles: true, cancelable: true }));
  });
  await settle();
};
const close = async (...names: string[]) => {
  await act(async () => names.forEach((name) => setOpen(name, false)));
  await settle();
};
const focused = () => document.activeElement?.getAttribute("data-name") ?? document.activeElement?.tagName;

const named = (name: string): object => ({ "data-name": name });
const button = (name: string, onClick?: () => void) => h("button", { ...named(name), key: name, onClick }, name);
type State = Record<string, boolean>;
const show = async (page: (open: State) => ReactNode) => {
  let state: State = {};
  setOpen = (name, open) => {
    state = { ...state, [name]: open };
    root.render(page(state));
  };
  await act(async () => root.render(page(state)));
};
const dialog = (name: string, open: State, props: Partial<ComponentProps<typeof DialogContent>> = {}, ...children: ReactNode[]) =>
  h(Dialog, { key: name, open: !!open[name], onOpenChange: (next) => setOpen(name, next) },
    h(DialogContent, props,
      h(DialogTitle, null, name), h(DialogDescription, null, name), button(`in ${name}`), ...children));

/** As in the app: what closes stays on screen until its animation ends. */
const animateExit = () => {
  const style = document.head.appendChild(document.createElement("style"));
  style.id = "exit";
  style.textContent = '[data-state="open"] { animation-name: enter } [data-state="closed"] { animation-name: exit }';
};
const endAnimations = async () => {
  await act(async () => {
    for (const closing of document.querySelectorAll('body > [data-state="closed"], [data-slot$="content"][data-state="closed"]')) {
      closing.dispatchEvent(Object.assign(new Event("animationend", { bubbles: true }), { animationName: "exit" }));
    }
  });
  await settle();
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  await settle();
  host.remove();
  document.getElementById("exit")?.remove();
  vi.unstubAllGlobals();
});

it.each<[string, (open: boolean) => ReactNode]>([
  ["dialog", (open) => h(Dialog, { open }, h(DialogContent, null, h(DialogTitle), h(DialogDescription), button("inside")))],
  ["dialog with an autofocus field", (open) =>
    h(Dialog, { open }, h(DialogContent, null, h(DialogTitle), h(DialogDescription), h("input", { ...named("inside"), autoFocus: true })))],
  ["sheet", (open) => h(Sheet, { open }, h(SheetContent, null, h(SheetTitle), h(SheetDescription), button("inside")))],
  ["alert dialog", (open) =>
    h(AlertDialog, { open }, h(AlertDialogContent, null, h(AlertDialogTitle), h(AlertDialogDescription), h(AlertDialogCancel, { ...named("inside") })))],
  ["command dialog", (open) => h(CommandDialog, { open }, button("inside"))],
])("gives focus back to the plain button that opened a %s", async (_name, popup) => {
  await show((open) => [button("opener", () => setOpen("it", true)), h("div", { key: "popup" }, popup(!!open.it))]);
  await press("opener");
  expect(element("inside")).not.toBeNull();
  expect(focused()).not.toBe("opener");

  await close("it");
  expect(element("inside")).toBeNull();
  expect(focused()).toBe("opener");
});

it("keeps giving focus to the dialog's own trigger", async () => {
  await show((open) => [
    button("elsewhere"),
    h(Dialog, { key: "d", open: !!open.it, onOpenChange: (next) => setOpen("it", next) },
      h(DialogTrigger, { ...named("trigger") }),
      h(DialogContent, null, h(DialogTitle), h(DialogDescription))),
  ]);
  await press("trigger");
  await close("it");
  expect(focused()).toBe("trigger");

  // Opened by a shortcut while focus was somewhere else: still the trigger, as before.
  element("elsewhere").focus();
  await act(async () => setOpen("it", true));
  await settle();
  await close("it");
  expect(focused()).toBe("trigger");
});

it("leaves the last word to the caller's own focus handlers", async () => {
  const onOpenAutoFocus = vi.fn((event: Event) => {
    event.preventDefault();
    element("second").focus();
  });
  let handles = true;
  const onCloseAutoFocus = vi.fn((event: Event) => {
    if (!handles) return;
    event.preventDefault();
    element("elsewhere").focus();
  });
  await show((open) => [
    button("elsewhere"),
    button("opener", () => setOpen("it", true)),
    dialog("it", open, { onOpenAutoFocus, onCloseAutoFocus }, button("second")),
  ]);

  await press("opener");
  expect(focused()).toBe("second");
  await close("it");
  expect(focused()).toBe("elsewhere");

  // A handler that does not prevent the default gets the shared behaviour.
  handles = false;
  await press("opener");
  await close("it");
  expect(onCloseAutoFocus).toHaveBeenCalledTimes(2);
  expect(focused()).toBe("opener");
});

it("goes back one dialog at a time, and all the way when both close", async () => {
  await show((open) => [
    button("opener", () => setOpen("outer", true)),
    dialog("outer", open, {}, button("discard", () => setOpen("inner", true))),
    dialog("inner", open),
  ]);
  await press("opener");
  await press("discard");
  expect(focused()).toBe("in inner");
  await close("inner");
  expect(focused()).toBe("discard");
  await close("outer");
  expect(focused()).toBe("opener");

  await press("opener");
  await press("discard");
  await close("inner", "outer");
  expect(focused()).toBe("opener");
});

it("gives focus back through a nested alert dialog", async () => {
  await show((open) => [
    button("opener", () => setOpen("outer", true)),
    dialog("outer", open, {}, button("discard", () => setOpen("inner", true))),
    h(AlertDialog, { key: "inner", open: !!open.inner, onOpenChange: (next) => setOpen("inner", next) },
      h(AlertDialogContent, null,
        h(AlertDialogTitle, null, "inner"), h(AlertDialogDescription, null, "inner"),
        h(AlertDialogCancel, { ...named("in inner") }))),
  ]);
  await press("opener");
  await press("discard");
  expect(focused()).toBe("in inner");
  await close("inner");
  expect(focused()).toBe("discard");
  await close("outer");
  expect(focused()).toBe("opener");
});

for (const animated of [false, true]) {
  const how = animated ? "with exit animations" : "without animations";
  const start = () => { if (animated) animateExit(); };

  it(`gives focus to the menu's button when a menu item opened the dialog, ${how}`, async () => {
    start();
    await show((open) => [
      h(DropdownMenu, { key: "m" },
        h(DropdownMenuTrigger, { ...named("menu button") }),
        h(DropdownMenuContent, null,
          h(DropdownMenuItem, { ...named("item"), onSelect: () => setOpen("it", true) }),
          h(DropdownMenuItem, { ...named("click item"), onClick: () => setOpen("it", true) }),
          h(DropdownMenuItem, { ...named("late item"), onSelect: () => void setTimeout(() => setOpen("it", true), 5) }),
          h(DropdownMenuSub, null,
            h(DropdownMenuSubTrigger, { ...named("more") }),
            h(DropdownMenuSubContent, null, h(DropdownMenuItem, { ...named("sub item"), onSelect: () => setOpen("it", true) }))))),
      dialog("it", open),
    ]);
    // The late one opens while the menu is still fading out.
    for (const item of ["item", "click item", "sub item", ...(animated ? ["late item"] : [])]) {
      await key("menu button", "Enter");
      if (item === "sub item") await key("more", "ArrowRight");
      await press(item);
      await endAnimations();
      expect(element(item), item).toBeNull();
      expect(focused(), item).toBe("in it");

      await close("it");
      await endAnimations();
      expect(element("in it"), item).toBeNull();
      expect(focused(), item).toBe("menu button");
    }
  });

  it(`gives focus to the menu's button when a menu item opened an alert dialog, ${how}`, async () => {
    start();
    await show((open) => [
      h(DropdownMenu, { key: "m" },
        h(DropdownMenuTrigger, { ...named("menu button") }),
        h(DropdownMenuContent, null,
          h(DropdownMenuItem, { ...named("item"), onSelect: () => setOpen("it", true) }))),
      h(AlertDialog, { key: "it", open: !!open.it, onOpenChange: (next) => setOpen("it", next) },
        h(AlertDialogContent, null,
          h(AlertDialogTitle, null, "it"), h(AlertDialogDescription, null, "it"),
          h(AlertDialogCancel, { ...named("in it") }))),
    ]);
    await key("menu button", "Enter");
    await press("item");
    await endAnimations();
    expect(focused()).toBe("in it");
    await close("it");
    await endAnimations();
    expect(focused()).toBe("menu button");
  });

  it(`gives focus to the popover's button when the popover is gone, ${how}`, async () => {
    start();
    await show((open) => [
      h(Popover, { key: "p", open: !!open.popover, onOpenChange: (next) => setOpen("popover", next) },
        h(PopoverTrigger, { ...named("popover button") }),
        h(PopoverContent, null, button("in popover", () => setOpen("it", true)))),
      dialog("it", open),
    ]);
    await press("popover button");
    await press("in popover");
    expect(focused()).toBe("in it");
    await close("popover");
    await endAnimations();
    expect(element("in popover")).toBeNull();

    await close("it");
    await endAnimations();
    expect(focused()).toBe("popover button");
  });
}

it("gives focus to what opened the command palette when the palette opened the dialog", async () => {
  animateExit();
  await show((open) => [
    button("opener", () => setOpen("palette", true)),
    h(CommandDialog, { key: "palette", open: !!open.palette },
      button("command", () => { setOpen("palette", false); setOpen("it", true); })),
    dialog("it", open),
  ]);
  await press("opener");
  await press("command");
  await endAnimations();
  expect(element("command")).toBeNull();
  expect(focused()).toBe("in it");

  await close("it");
  await endAnimations();
  expect(focused()).toBe("opener");
});

it("does not take focus from something that already has it", async () => {
  await show((open) => [
    button("opener", () => setOpen("it", true)),
    h("textarea", { key: "prompt", ...named("prompt") }),
    dialog("it", open),
  ]);
  await press("opener");
  await act(async () => {
    setOpen("it", false);
    setTimeout(() => element("prompt").focus());
  });
  await settle();
  expect(focused()).toBe("prompt");
});

it("gives focus to the menu's button when the dialog opened between the menu's end and its return of focus", async () => {
  await show((open) => [
    h(DropdownMenu, { key: "m" },
      h(DropdownMenuTrigger, { ...named("menu button") }),
      h(DropdownMenuContent, null, h(DropdownMenuItem, { ...named("item") }))),
    h("textarea", { key: "prompt", ...named("prompt") }),
    dialog("it", open),
  ]);
  const openInTheGap = async () => {
    await key("menu button", "Enter");
    act(() => element("item").focus());
    act(() => element("item").click());
    expect(element("item")).toBeNull();
    expect(focused()).toBe("BODY");
    act(() => setOpen("it", true));
    await settle();
    expect(focused()).toBe("in it");
  };
  await openInTheGap();
  await close("it");
  expect(focused()).toBe("menu button");

  // Not from what was clicked meanwhile.
  await openInTheGap();
  await act(async () => {
    setOpen("it", false);
    setTimeout(() => element("prompt").focus());
  });
  await settle();
  expect(focused()).toBe("prompt");
});

it("does not go back to an earlier element when nothing has focus and nothing was removed", async () => {
  await show((open) => [button("earlier"), dialog("it", open)]);
  await act(async () => { element("earlier").focus(); element("earlier").blur(); });
  await act(async () => setOpen("it", true));
  await settle();
  await close("it");
  expect(focused()).toBe("BODY");
});

it("does nothing when the opener is gone and nothing stands in for it", async () => {
  await show((open) => [!open.it && button("opener", () => setOpen("it", true)), dialog("it", open)]);
  await press("opener");
  await act(async () => element("in it").focus());
  await close("it");
  expect(element("in it")).toBeNull();
  expect(focused()).toBe("BODY");
});
