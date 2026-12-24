"use client";

import type { ReactNode } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface IntegrationsDialogFrameProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  inProject: boolean;
  children: ReactNode;
}

/** The dialog without its contents. Must not import the catalog: the project page loads this up front. */
export const IntegrationsDialogFrame = ({ open, onOpenChange, inProject, children }: IntegrationsDialogFrameProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="flex max-h-[85dvh] min-w-0 flex-col overflow-x-hidden sm:max-w-2xl">
      <DialogHeader className="min-w-0 shrink-0">
        <DialogTitle>Integrations</DialogTitle>
        <DialogDescription>
          {inProject
            ? "Connect services and link them to this project."
            : "Connect external services so your agent can use their tools."}
        </DialogDescription>
      </DialogHeader>
      {children}
    </DialogContent>
  </Dialog>
);
