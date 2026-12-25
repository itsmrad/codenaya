"use client";

import { useSyncExternalStore } from "react";

import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { useIsMac } from "@/lib/hooks/use-is-mac";
import { formatShortcutKey } from "@/lib/shortcuts";

const noopSubscribe = () => () => {};

/**
 * A key combination as the reader's own keyboard names it: `mod+k` is ⌘ K or Ctrl K.
 * Unseen until the keyboard is known, so ⌘ never flashes on Windows and Linux.
 */
export const Keys = ({ combo }: { combo: string }) => {
  const isMac = useIsMac();
  const known = useSyncExternalStore(noopSubscribe, () => true, () => false);
  return (
    <KbdGroup className={known ? undefined : "invisible"}>
      {combo.split("+").map((key) => (
        <Kbd key={key}>{formatShortcutKey(key, isMac)}</Kbd>
      ))}
    </KbdGroup>
  );
};
