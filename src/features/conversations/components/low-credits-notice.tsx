"use client";

import Link from "next/link";

import { MIN_SWARM_CREDITS, PLATFORM_UNAVAILABLE_MESSAGE } from "@/features/billing/credits";
import { formatCredits } from "@/features/billing/plans";
import { USAGE_SETTINGS_URL } from "@/features/settings/nav";

import { useStartCredits } from "../hooks/use-start-credits";

/**
 * One line above or below the composer when under 20% of the day or month is
 * left (#526), or when the credits left can't start the picked model (#643).
 */
export const LowCreditsNotice = ({ modelId, continuingSwarm = false, swarmMode = false }: { modelId?: string; continuingSwarm?: boolean; swarmMode?: boolean }) => {
  const { usage, neededFor } = useStartCredits();
  if (!usage) return null;
  const { left, period } = usage;
  if (usage.blocked) {
    return (
      <p role="status" aria-live="polite" className="mt-2 px-1 text-xs text-muted-foreground">
        {PLATFORM_UNAVAILABLE_MESSAGE}
      </p>
    );
  }
  if (continuingSwarm) {
    if (!usage.isLow && left >= MIN_SWARM_CREDITS) return null;
    return (
      <p role="status" aria-live="polite" className="mt-2 px-1 text-xs text-muted-foreground">
        You have {formatCredits(left)} {left === 1 ? "credit" : "credits"} left. Your swarm is already underway, and we’ll let it finish.
      </p>
    );
  }
  const needed = neededFor(modelId, swarmMode);
  const shortForModel = left < needed;
  if (!usage.isLow && !shortForModel) return null;

  return (
    <p role="status" aria-live="polite" className="mt-2 px-1 text-xs text-muted-foreground">
      {left === 0 ? "No" : `Only ${formatCredits(left)}`} {left === 1 ? "credit" : "credits"} left
      {period && ` ${period}`}
      {left > 0 && shortForModel ? ` (~${formatCredits(needed)} needed to start)` : ""}.{" "}
      <Link href={USAGE_SETTINGS_URL} className="text-foreground underline underline-offset-2">
        See usage
      </Link>
    </p>
  );
};
