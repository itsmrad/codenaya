"use client";

import { useRef, useState } from "react";
import type { FunctionReturnType } from "convex/server";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { changeSubscription, openPortal } from "@/features/billing/checkout";
import { usePendingRequest } from "@/features/billing/hooks/use-pending-request";
import { formatBillingDate } from "@/features/billing/usage";

import type { api } from "../../../../convex/_generated/api";

type Management = FunctionReturnType<typeof api.billingLifecycle.mine>;

const renewalText = ({ renewal, dateMs, pending, canCancel, ended }: Management, proUntilMs: number | null) => {
  if (renewal !== "none" && dateMs !== null) {
    const text = `Your subscription ${renewal} on ${formatBillingDate(dateMs)}.`;
    // Dodo can't restore an ended subscription, and checkout refuses a second one while this is paid up.
    // After a refunded renewal, access ends before the date checkout goes by.
    return ended && proUntilMs !== null
      ? `${text} It can't be continued, but you keep Pro and your credits until ${formatBillingDate(proUntilMs)}, and can subscribe again after ${formatBillingDate(dateMs)}.`
      : text;
  }
  return pending || canCancel ? "Your next renewal isn't confirmed yet." : "You have no active subscription.";
};

/**
 * Cancel, continue and the hosted portal. `state` is the only word on what
 * happened: a request that was accepted still shows as being confirmed.
 * `proUntilMs` is when paid access ends, null when the user has none to keep.
 */
export const BillingManagement = ({ state, proUntilMs }: { state: Management; proUntilMs: number | null }) => {
  const [busy, setBusy] = usePendingRequest();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);

  const change = async (operation: "cancel" | "uncancel") => {
    setBusy(true);
    setError(null);
    setError(await changeSubscription(operation));
    setBusy(false);
    // The button that was pressed is gone while the change is confirmed: keep keyboard focus here.
    statusRef.current?.focus();
  };

  const manage = async () => {
    setBusy(true);
    setError(null);
    const result = await openPortal();
    if ("url" in result) {
      // Stays busy while the browser leaves for the portal.
      window.location.assign(result.url);
      return;
    }
    setError(result.error);
    setBusy(false);
  };

  const status = state.pending
    ? "Your change is being confirmed. This usually takes a minute or two, sometimes longer. You can leave this page."
    : busy
      ? "Working on it..."
      : error;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Manage subscription</CardTitle>
        <CardDescription>{renewalText(state, proUntilMs)}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-3">
          {state.canResume && (
            <Button disabled={busy} onClick={() => void change("uncancel")}>
              Continue my subscription
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={() => void manage()}>
            Manage billing
          </Button>
          {state.canCancel && (
            <Button variant="outline" disabled={busy} onClick={() => setConfirmOpen(true)}>
              Cancel subscription
            </Button>
          )}
        </div>
        <p
          ref={statusRef}
          role="status"
          tabIndex={-1}
          className={status !== null && status === error ? "text-sm text-destructive outline-none" : "text-sm text-muted-foreground outline-none"}
        >
          {status}
        </p>
      </CardContent>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel your subscription?</AlertDialogTitle>
            <AlertDialogDescription>
              {proUntilMs === null
                ? "Your subscription won't renew."
                : `You keep Pro until ${formatBillingDate(proUntilMs)}, and it won't renew after that.`}{" "}
              Cancelling doesn&apos;t refund payments you&apos;ve already made.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep subscription</AlertDialogCancel>
            <AlertDialogAction onClick={() => void change("cancel")}>Cancel subscription</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};
