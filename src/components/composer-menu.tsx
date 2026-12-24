"use client";

import { type KeyboardEvent, type ReactNode, useState } from "react";

import { Command, CommandGroup, CommandItem, CommandList } from "@/components/ui/command";

export interface ComposerMenuItem {
  key: string;
  value: string;
  label: string;
  /** Shown muted after the label. */
  detail?: string;
}

/**
 * State for a picker the message box opens while something like `/name` or
 * `@file` is typed: open while there are `items`, with a keydown handler for the
 * textarea (arrows move, Enter/Tab insert, Esc closes).
 */
export const useComposerMenu = (input: string, items: ComposerMenuItem[], select: (value: string) => void) => {
  const [active, setActive] = useState("");
  // The input as it was when Esc closed the menu; typing reopens it.
  const [dismissedAt, setDismissedAt] = useState<string | null>(null);

  const open = items.length > 0 && dismissedAt !== input;
  const index = Math.max(0, items.findIndex((item) => item.value === active));
  const activeValue = items[index]?.value ?? "";

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || event.nativeEvent.isComposing) return;
    switch (event.key) {
      case "ArrowDown":
        setActive(items[(index + 1) % items.length].value);
        break;
      case "ArrowUp":
        setActive(items[(index - 1 + items.length) % items.length].value);
        break;
      case "Enter":
      case "Tab":
        if (event.shiftKey) return;
        select(activeValue);
        break;
      case "Escape":
        // Closing the menu must not also stop a run or close a dialog.
        event.stopPropagation();
        setDismissedAt(input);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  /** For a live region: focus stays in the textarea, so nothing else says what is picked. */
  const announcement = open ? `${activeValue}, ${index + 1} of ${items.length}` : "";

  return { open, items, activeValue, setActive, select, onKeyDown, announcement };
};

interface ComposerMenuProps {
  menu: ReturnType<typeof useComposerMenu>;
  /** What it lists, such as "Skills". */
  heading: string;
  hint: string;
  icon: (item: ComposerMenuItem) => ReactNode;
}

/**
 * The list shown above the composer. Focus stays in the textarea, which drives
 * it through `useComposerMenu`.
 */
export const ComposerMenu = ({ menu, heading, hint, icon }: ComposerMenuProps) => (
  <Command
    value={menu.activeValue}
    onValueChange={menu.setActive}
    shouldFilter={false}
    className="absolute inset-x-0 bottom-full z-20 mb-2 h-auto w-auto origin-bottom animate-in rounded-xl bg-popover p-1 shadow-float ring-1 ring-border fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none"
  >
    <CommandList label={heading}>
      <CommandGroup heading={heading} className="p-0">
        {menu.items.map((item) => (
          <CommandItem
            key={item.key}
            value={item.value}
            onSelect={() => menu.select(item.value)}
            // Keep focus in the textarea.
            onMouseDown={(event) => event.preventDefault()}
            className="h-9 rounded-[6px] px-2 max-md:h-11 pointer-coarse:h-11"
          >
            {icon(item)}
            <span className="max-w-3/4 shrink-0 truncate text-[13px] font-medium">{item.label}</span>
            <span className="truncate text-xs text-muted-foreground">{item.detail}</span>
          </CommandItem>
        ))}
      </CommandGroup>
    </CommandList>
    <p className="border-t border-border px-2 pt-1.5 pb-1 text-xs text-muted-foreground">{hint}</p>
  </Command>
);
