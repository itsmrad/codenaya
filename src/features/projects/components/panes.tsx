"use client";

import { Allotment, type AllotmentProps } from "allotment";
import { useState } from "react";

/** The sizes with a closed pane at the size it reopens at, taken from the other one. */
const withClosed = (last: number[], next: number[]) => {
  const closed = next.findIndex((size) => size <= 0);
  if (closed < 0) return next;
  const total = next[0] + next[1];
  return next.map((_, index) => (index === closed ? last[closed] : total - last[closed]));
};

/**
 * Two panes with a divider. Next keeps a page you leave and shows it again when you come back. Allotment then builds
 * itself anew from `defaultSizes` and does not measure, as its box has the size it had: a preview 450px high in a taller
 * pane. So the default sizes are always the last ones.
 */
export const Panes = ({ defaultSizes, onChange, ...props }: AllotmentProps & { defaultSizes: number[] }) => {
  const [sizes, setSizes] = useState(defaultSizes);
  return (
    <Allotment
      {...props}
      defaultSizes={sizes}
      onChange={(next) => {
        setSizes((last) => withClosed(last, next));
        onChange?.(next);
      }}
    />
  );
};
