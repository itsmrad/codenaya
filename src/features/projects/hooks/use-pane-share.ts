import { type MouseEvent, useRef, useState } from "react";

import { type IdeLayout, loadIdeLayout, saveIdeLayout } from "../utils/ide-session";

/**
 * Keeps how wide the first of two panes is, per project in this browser.
 * `panes` goes on the Allotment, `onDoubleClick` on an element around it. Only
 * the starting sizes come from here, so the Allotment is never remounted, and
 * it holds them within the panes' own limits.
 */
export const usePaneShare = (
  projectId: string,
  pane: keyof Pick<IdeLayout, "chatShare" | "explorerShare">,
  defaultSizes: [number, number],
) => {
  const [share, setShare] = useState(() => loadIdeLayout(projectId)[pane]);
  const sizes = useRef<number[]>([]);
  const save = ([first = 0, rest = 0]: number[]) => {
    // A closed pane has no width; it reopens at the one it had.
    if (first <= 0 || rest <= 0) return;
    const next = first / (first + rest);
    setShare(next);
    const layout: IdeLayout = {};
    layout[pane] = next;
    saveIdeLayout(projectId, layout);
  };
  const total = defaultSizes[0] + defaultSizes[1];

  return {
    panes: {
      defaultSizes: share === undefined ? defaultSizes : [share * total, (1 - share) * total],
      onChange: (next: number[]) => {
        sizes.current = next;
      },
      onDragEnd: save,
    },
    // A double click on the divider resets the panes, which Allotment doesn't report as a drag.
    onDoubleClick: (event: MouseEvent) => {
      if ((event.target as Element).closest('[data-testid="sash"]')) save(sizes.current);
    },
  };
};
