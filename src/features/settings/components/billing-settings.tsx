"use client";

import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { type CheckoutSku, startCheckout } from "@/features/billing/checkout";
import { useBillingManagement } from "@/features/billing/hooks/use-billing-management";
import { useBillingSummary } from "@/features/billing/hooks/use-billing-summary";
import { usePendingRequest } from "@/features/billing/hooks/use-pending-request";
import { formatCredits, PLANS, TOP_UP } from "@/features/billing/plans";
import { formatBillingDate } from "@/features/billing/usage";

import type { api } from "../../../../convex/_generated/api";
import { BillingManagement } from "./billing-management";

type Summary = FunctionReturnType<typeof api.billingSummary.mine>;

const planLabel = (summary: Summary | undefined) => {
  if (summary === undefined) return "Loading...";
  if (summary.plan === "pro" && summary.paidThroughMs !== null) return `Pro — paid through ${formatBillingDate(summary.paidThroughMs)}`;
  return "Free";
};

/** Why platform credits can't be used, for a summary whose `platformAllowed` is false. */
const blockedMessage = ({ reason }: Summary) => {
  if (reason === "on_hold") return "Billing is on hold for your account, so your credits can't be used. Contact support.";
  if (reason === "deleted") return "This account has been deleted, so it has no credits to use.";
  return "Credits are unavailable for your account right now. Contact support.";
};

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-baseline justify-between gap-4 text-sm">
    <span className="text-muted-foreground">{label}</span>
    <span className="tabular-nums font-medium">{value}</span>
  </div>
);

const BillingSummaryCard = ({ summary }: { summary: Summary | undefined }) => (
  <Card>
    <CardHeader>
      <CardTitle>Current plan</CardTitle>
      <CardDescription>{planLabel(summary)}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-3">
      {summary === undefined ? (
        <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
          <Spinner className="size-4" />
          Loading credits...
        </div>
      ) : (
        <>
          {!summary.platformAllowed && (
            <Alert variant="destructive">
              <AlertDescription>{blockedMessage(summary)}</AlertDescription>
            </Alert>
          )}
          <Row label="Available to use now" value={formatCredits(summary.creditsLeft)} />
          {/* Balances only while they can be spent: a held account must not read as having credits. */}
          {summary.platformAllowed && (
            <>
              <Row label="Paid credits" value={formatCredits(summary.paidCreditsRemaining)} />
              {summary.freeRemaining !== null && (
                <Row label="Free credits this month" value={formatCredits(summary.freeRemaining)} />
              )}
            </>
          )}
          {summary.debt > 0 && <Row label="Credits owed" value={formatCredits(summary.debt)} />}
          {summary.platformAllowed && summary.dayLeft !== null && summary.paidCreditsRemaining > 0 && (
            <p className="text-xs text-muted-foreground">
              Without Pro, you can use up to {PLANS.free.dailyCreditCap} credits a day.
            </p>
          )}
        </>
      )}
    </CardContent>
  </Card>
);

/** The caller's plan and credits, live: fulfillment updates it once Dodo confirms a payment. */
export const BillingSummary = () => <BillingSummaryCard summary={useBillingSummary()} />;

export const BillingSettings = ({ enabled, topUpsEnabled }: { enabled: boolean; topUpsEnabled: boolean }) => {
  const management = useBillingManagement();
  const hasBillingAccount = management?.hasBillingAccount === true;
  const summary = useBillingSummary(enabled || hasBillingAccount);
  const [pending, setPending] = usePendingRequest();
  const [error, setError] = useState<string | null>(null);

  // The flag turns off buying only: whoever has a billing account can still manage it.
  if (!enabled && !hasBillingAccount) {
    return (
      <Alert>
        <AlertDescription>
          {management === undefined ? "Loading billing..." : <>Billing isn&apos;t enabled yet.</>}
        </AlertDescription>
      </Alert>
    );
  }

  const checkout = async (sku: CheckoutSku) => {
    setPending(true);
    setError(null);
    const result = await startCheckout(sku);
    if ("url" in result) {
      // Stays pending while the browser leaves for Dodo.
      window.location.assign(result.url);
      return;
    }
    setError(result.error);
    setPending(false);
  };

  return (
    <div className="space-y-6">
      <BillingSummaryCard summary={summary} />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-3 empty:hidden">
        {/* No buying while blocked: checkout refuses held and deleted accounts. */}
        {enabled && summary?.platformAllowed && summary.plan !== "pro" && (
          <Button disabled={pending} onClick={() => void checkout("pro_monthly")}>
            Subscribe to Pro
          </Button>
        )}
        {/* Top-ups are Pro-only: checkout refuses Free with `not_pro`. */}
        {enabled && topUpsEnabled && summary?.platformAllowed && summary.plan === "pro" && (
          <Button variant="outline" disabled={pending} onClick={() => void checkout("top_up")}>
            Buy {formatCredits(TOP_UP.credits)} credits
          </Button>
        )}
      </div>
      {management?.hasBillingAccount && (
        <BillingManagement state={management} proUntilMs={summary?.platformAllowed ? summary.paidThroughMs : null} />
      )}
    </div>
  );
};
