"use client";

import type { ReactNode } from "react";
import Link from "next/link";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { useAiPreferences } from "@/features/ai-providers/hooks/use-ai-providers";
import { useCreditUsage } from "@/features/billing/hooks/use-credit-usage";
import { PLATFORM_UNAVAILABLE_MESSAGE } from "@/features/billing/credits";
import { formatCredits } from "@/features/billing/plans";
import { type Allowance, formatResetTime } from "@/features/billing/usage";

import { AI_PROVIDERS_SETTINGS_URL } from "../nav";

const Balance = ({ label, value, children }: { label: string; value: ReactNode; children?: ReactNode }) => (
  <div className="space-y-2.5">
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[15px]">
      <span className="font-medium">{label}</span>
      <span className="text-muted-foreground tabular-nums">{value}</span>
    </div>
    {children}
  </div>
);

const Credits = ({ amount }: { amount: number }) => (
  <span className="font-medium text-foreground">{formatCredits(amount)}</span>
);

const AllowanceBalance = ({ label, allowance, resetsAt }: { label: string; allowance: Allowance; resetsAt: number }) => (
  <Balance label={label} value={<><Credits amount={allowance.left} /> of {formatCredits(allowance.total)} credits left</>}>
    <Progress value={allowance.percentLeft} aria-label={`${label}: credits left`} />
    <p className="text-sm text-muted-foreground">
      Resets <time dateTime={new Date(resetsAt).toISOString()}>{formatResetTime(resetsAt)}</time>
    </p>
  </Balance>
);

const PaidBalance = ({ label, credits, note }: { label: string; credits: number; note?: string }) => (
  <Balance label={label} value={<><Credits amount={credits} /> {credits === 1 ? "credit" : "credits"}</>}>
    {note && <p className="text-sm text-pretty text-muted-foreground">{note}</p>}
  </Balance>
);

export const UsageSettings = () => {
  const usage = useCreditUsage();
  const preferences = useAiPreferences();

  return (
    <>
      {usage === undefined ? (
        // As tall as a Free user's numbers, so the text below doesn't jump.
        <div className="flex min-h-72 items-start gap-2 text-[15px] text-muted-foreground sm:min-h-50">
          <Spinner className="mt-1 size-4" />
          Loading usage...
        </div>
      ) : (
        <>
          {usage.blocked ? (
            <Alert variant="destructive">
              <AlertDescription>{PLATFORM_UNAVAILABLE_MESSAGE}</AlertDescription>
            </Alert>
          ) : (
            // What a run can spend: the least of today's and this month's, after what is owed.
            <p className="flex flex-wrap items-baseline gap-x-3 text-lg text-muted-foreground">
              <span className="text-7xl leading-none font-semibold tracking-[-0.03em] text-foreground">
                {formatCredits(usage.left)}
              </span>
              {usage.left === 1 ? "credit" : "credits"} to use now
            </p>
          )}
          <div className="grid gap-x-12 gap-y-8 empty:hidden sm:grid-cols-2">
            {usage.day && <AllowanceBalance label="Today" allowance={usage.day} resetsAt={usage.dayResetsAt} />}
            {usage.month && <AllowanceBalance label="This month" allowance={usage.month} resetsAt={usage.monthResetsAt} />}
            {!usage.blocked && (usage.paid > 0 || !usage.month) && (
              <PaidBalance
                label="Paid credits"
                credits={usage.paid}
                note={usage.paidThroughMs === null ? undefined : `Paid through ${formatResetTime(usage.paidThroughMs)}`}
              />
            )}
            {usage.debt > 0 && (
              <PaidBalance
                label="Credits owed"
                credits={usage.debt}
                note={`Taken from your credits first, which leaves ${formatCredits(usage.left)} to use now.`}
              />
            )}
          </div>
        </>
      )}
      <div className="max-w-prose space-y-3 text-[15px] text-pretty text-muted-foreground">
        <p>
          {usage ? `${usage.plan.name} plan. ` : ""}Runs on Codenaya&apos;s models use credits; 1 credit is
          $0.01 of AI usage. Runs on{" "}
          <Link href={AI_PROVIDERS_SETTINGS_URL} className="rounded-sm text-brand-text underline underline-offset-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            your own key
          </Link>{" "}
          don&apos;t.
        </p>
        {preferences?.defaultKeyId && (
          <p>Your default model runs on your own provider key.</p>
        )}
      </div>
    </>
  );
};
