import { useMutation, useQuery } from "convex/react";
import { format } from "date-fns";
import { XIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { convexErrorMessage } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** What this chat's agent waits for, and what it found, until the user closes it. */
export const ChatWaits = ({ conversationId }: { conversationId: Id<"conversations"> }) => {
  const waits = useQuery(api.chatWaits.list, { conversationId });
  const closeWait = useMutation(api.chatWaits.close);

  const close = async (waitId: Id<"chatWaits">, panel: Element | null) => {
    try {
      await closeWait({ waitId });
      // The button that was pressed goes with its line.
      panel?.querySelector<HTMLElement>("textarea[name=message]")?.focus();
    } catch (error) {
      toast.error(convexErrorMessage(error, "Couldn't close this. Try again in a moment."));
    }
  };

  return (
    // Always there, so a screen reader hears a report that comes later.
    <div role="status" aria-live="polite">
      {waits?.map(({ _id, waitsFor, until, report, url }) => (
        <div key={_id} className="mt-2 flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
          <p className="min-w-0 flex-1 wrap-anywhere">
            {report ?? (
              <span className="text-muted-foreground">
                Waiting for {waitsFor}, until {format(until, "d MMM, HH:mm")} at the latest.
              </span>
            )}
            {url && (
              <>
                {" "}
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-sm text-brand-text underline-offset-4 outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Open it
                </a>
              </>
            )}
          </p>
          {report ? (
            <Button
              type="button" variant="ghost" size="icon-sm" className="-my-1 -mr-1.5"
              aria-label={`Close: ${report}`}
              onClick={(event) => void close(_id, event.currentTarget.closest("[data-testid=chat-panel]"))}
            >
              <XIcon aria-hidden="true" />
            </Button>
          ) : (
            <Button
              type="button" variant="ghost" size="sm" className="-my-1.5 -mr-2"
              aria-label={`Stop waiting for ${waitsFor}`}
              onClick={(event) => void close(_id, event.currentTarget.closest("[data-testid=chat-panel]"))}
            >
              Stop waiting
            </Button>
          )}
        </div>
      ))}
    </div>
  );
};
