"use client";

import Link from "next/link";
import { useState } from "react";
import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { usePlatformModelsOrCatalog } from "@/features/ai-providers/hooks/use-ai-providers";
import { resolveCatalogModel } from "@/features/ai-providers/platform";
import { BILLING_SETTINGS_URL } from "@/features/settings/nav";

import { formatCredits, PLANS } from "../plans";
import { useFreeLimited } from "./plan-limits";

const STORAGE_KEY = "codenaya:freeLimitsDismissed";

const isDismissed = () => {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
};

const Note = () => {
  const [dismissed, setDismissed] = useState(isDismissed);
  const platform = usePlatformModelsOrCatalog();
  if (dismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // Best-effort: it still stays hidden while this composer is open.
    }
  };

  return (
    <div className="mt-2 flex items-center gap-1 px-1 text-xs text-muted-foreground">
      <p className="min-w-0">
        Free runs on {resolveCatalogModel(platform, undefined).name}, with {formatCredits(PLANS.free.monthlyCredits)}{" "}
        credits a month.{" "}
        <Link href={BILLING_SETTINGS_URL} className="text-foreground underline underline-offset-2">
          See plans
        </Link>
      </p>
      <Button type="button" size="icon-xs" variant="ghost" aria-label="Dismiss Free plan note" onClick={dismiss}>
        <XIcon className="size-3" />
      </Button>
    </div>
  );
};

/** What Free includes, by the model picker, until dismissed. Mounted only once the user is known to be limited. */
export const FreeLimitsNote = () => (useFreeLimited() ? <Note /> : null);
