"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import type { SecurityGateState } from "../hooks/use-security-gate";

const SecurityScanDialogView = dynamic(
  () => import("./security-scan-dialog-view").then((mod) => mod.SecurityScanDialogView),
  { ssr: false },
);

interface SecurityScanDialogProps {
  pending: SecurityGateState | null;
  onDismiss: () => void;
}

/** Loads the scan dialog on first finding, then keeps it mounted for the close animation. */
export const SecurityScanDialog = ({ pending, onDismiss }: SecurityScanDialogProps) => {
  const [mounted, setMounted] = useState(false);
  if (pending !== null && !mounted) setMounted(true);
  if (!mounted) return null;
  return <SecurityScanDialogView pending={pending} onDismiss={onDismiss} />;
};
