"use client";

import { useSyncExternalStore } from "react";

import { cn } from "@/lib/utils";

/**
 * Where a header shows the "Needs you" entry. The one component mounted in the
 * root layout portals into every slot on the page, so an empty slot takes no room.
 */
const BARS = {
  app: "h-full border-l border-border [&>button]:h-full [&>button]:px-4 [&>button]:text-sm sm:[&_[data-label]]:inline",
  // The project row is full in a narrow pane: glyph and count only.
  project: "[&>button]:h-8 [&>button]:rounded-lg [&>button]:px-2 [&>button]:text-xs @min-[60rem]/ide:[&_[data-label]]:inline",
};

let slots: HTMLElement[] = [];
const listeners = new Set<() => void>();

const change = (next: HTMLElement[]) => {
  slots = next;
  listeners.forEach((listener) => listener());
};

const register = (node: HTMLDivElement) => {
  change([...slots, node]);
  return () => change(slots.filter((slot) => slot !== node));
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

const NONE: HTMLElement[] = [];

export const getNeedsYouSlots = () => slots;

export const useNeedsYouSlots = () => useSyncExternalStore(subscribe, getNeedsYouSlots, () => NONE);

export const NeedsYouSlot = ({ bar = "app" }: { bar?: keyof typeof BARS }) => (
  <div ref={register} className={cn("flex shrink-0 empty:hidden", BARS[bar])} />
);
