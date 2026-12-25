import type { ReactNode, Ref } from "react";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

export type PanelDialogState = { open: boolean; onOpenChange: (open: boolean) => void };

/** A popover's panel in a dialog of its own, for a phone, where the popover would lie on the menu that opened it. */
export const PanelDialog = ({ title, ref, children, ...state }: PanelDialogState & {
  title: string;
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
}) => (
  <Dialog {...state}>
    <DialogContent ref={ref} aria-describedby={undefined} className="max-h-[85dvh] overflow-y-auto">
      <DialogTitle>{title}</DialogTitle>
      <div className="min-w-0">{children}</div>
    </DialogContent>
  </Dialog>
);
