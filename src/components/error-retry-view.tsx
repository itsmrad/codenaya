import Link from "next/link";

import { Glyph } from "@/components/glyph/glyph";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ErrorRetryViewProps {
  /** Re-fetches and re-renders the failed route (Next's `retry`). */
  retry: () => void;
  description: string;
  /** Overrides the full-screen default, e.g. `h-auto py-16` inside a page layout. */
  className?: string;
}

/** A route's error fallback: what happened, Try again, and a way out to the dashboard. */
export const ErrorRetryView = ({ retry, description, className }: ErrorRetryViewProps) => (
  <div
    className={cn(
      "flex h-screen w-full flex-col items-center justify-center gap-6 bg-background px-6 text-center",
      className,
    )}
  >
    <Glyph name="failed" size={40} />
    <div className="space-y-3">
      <h1 className="text-4xl font-semibold tracking-[-0.04em] text-foreground md:text-5xl">
        Something went wrong
      </h1>
      <p className="mx-auto max-w-lg text-balance text-[17px] leading-relaxed text-foreground">{description}</p>
    </div>
    <div className="flex flex-col items-center gap-3">
      <Button onClick={() => retry()} size="lg" className="h-11 px-7">
        Try again
      </Button>
      <Link
        href="/"
        className="text-[16px] font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        Back to home
      </Link>
    </div>
  </div>
);
