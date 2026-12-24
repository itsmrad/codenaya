"use client";

import { NotebookTextIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { convexErrorMessage } from "@/lib/convex-error";

import { useClearBotNotes } from "../hooks/use-bots";
import { SAVE_NOTES_TOOL } from "../limits";
import { focusHeading } from "./bot-look";
import type { BotView } from "./bot-row";

/** What the bot noted for its next run, to read and clear. Notes stay readable after the owner unticks them. */
export const BotNotes = ({ bot }: { bot: BotView }) => {
  const clearNotes = useClearBotNotes();
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!bot.notes && !bot.toolNames.includes(SAVE_NOTES_TOOL)) {
    // Or the dialog would open by itself when the button comes back.
    if (open) setOpen(false);
    return null;
  }

  const clear = async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await clearNotes({ botId: bot._id });
      setOpen(false);
      toast.success(`Cleared the notes of ${bot.name}`);
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to clear the notes"));
    }
    setClearing(false);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button ref={trigger} variant="ghost" size="icon-sm" aria-label={`Notes of ${bot.name}`}>
          <NotebookTextIcon aria-hidden="true" />
        </Button>
      </DialogTrigger>
      <DialogContent
        // Clearing the notes of a bot that keeps none any more takes the button away.
        onCloseAutoFocus={(event) => {
          if (trigger.current?.isConnected) return;
          event.preventDefault();
          focusHeading();
        }}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">Notes of {bot.name}</DialogTitle>
          <DialogDescription>
            The bot writes these for its next run, so they can be wrong. If you clear them, a run in progress can&apos;t save any.
          </DialogDescription>
        </DialogHeader>
        {bot.notes ? (
          <>
            <p
              // Scrolls, so a keyboard has to reach it.
              tabIndex={0}
              role="region"
              aria-label="Notes"
              className="max-h-[50dvh] overflow-y-auto rounded-md border bg-well p-3 text-sm wrap-anywhere whitespace-pre-wrap outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {bot.notes}
            </p>
            <DialogFooter>
              <Button variant="destructive" onClick={() => void clear()} aria-disabled={clearing} className="aria-disabled:opacity-50">
                {clearing && <Spinner />}
                Clear notes
              </Button>
            </DialogFooter>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No notes yet.</p>
        )}
      </DialogContent>
    </Dialog>
  );
};
