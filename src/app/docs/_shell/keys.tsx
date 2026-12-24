"use client";

import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { useIsMac } from "@/lib/hooks/use-is-mac";
import { formatShortcutKey } from "@/lib/shortcuts";

/** A key combination as the reader's own keyboard names it: `mod+k` is ⌘ K or Ctrl K. */
export const Keys = ({ combo }: { combo: string }) => {
  const isMac = useIsMac();
  return (
    <KbdGroup>
      {combo.split("+").map((key) => (
        <Kbd key={key}>{formatShortcutKey(key, isMac)}</Kbd>
      ))}
    </KbdGroup>
  );
};
