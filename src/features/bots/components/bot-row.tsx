"use client";

import { format } from "date-fns";
import { PencilIcon, PlayIcon, Trash2Icon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { convexErrorMessage } from "@/lib/convex-error";

import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../../convex/_generated/api";
import { useBotsOff, useUpdateBot } from "../hooks/use-bots";
import { FAILURES_TO_DISABLE, handoffsPaused, MAX_OWN_KEY_TOKENS_PER_RUN } from "../limits";
import { HANDOFFS_PAUSED } from "../refusals";
import { createRunPress, deleteBot, requestError } from "../requests";
import { BOTS_OFF_ID, BotMark, RunStatus, focusHeading, focusHeadingFrom, markOf } from "./bot-look";
import { BotEvents } from "./bot-events";
import { BotNotes } from "./bot-notes";
import { ScheduleStatus } from "./bot-schedule";
import { BotSuggestions } from "./bot-suggestions";

export type BotView = FunctionReturnType<typeof api.botViews.list>["bots"][number];

export const formatRunTime = (at: number) => format(at, "d MMM, HH:mm");

/** One bot: who it is, how its last run went, its switch, and Run. */
export const BotRow = ({ bot, onEdit }: { bot: BotView; onEdit: (bot: BotView) => void }) => {
  const updateBot = useUpdateBot();
  const off = useBotsOff();
  const [press] = useState(() => createRunPress(bot._id));
  const [pressTry] = useState(() => createRunPress(bot._id, undefined, true));
  const [starting, setStarting] = useState<"run" | "trial" | null>(null);
  // Kept with the bot's version, so editing or switching the bot clears it.
  const [refusal, setRefusal] = useState<{ reason: string; version: number } | null>(null);
  const reason = !off && refusal?.version === bot.updatedAt ? refusal.reason : null;
  const [allowing, setAllowing] = useState(false);
  const runButton = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLLIElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  // A quick answer can come before the dialog has handed focus back.
  const deleted = useRef(false);
  const autoDisabled = !bot.enabled && bot.consecutiveFailures >= FAILURES_TO_DISABLE;

  const run = async (kind: "run" | "trial") => {
    if (off || starting) return;
    setStarting(kind);
    setRefusal(null);
    const { lastRun } = bot;
    const why = await (kind === "run" ? press : pressTry)(lastRun?.status === "running" ? undefined : lastRun?.runId);
    if (why) setRefusal({ reason: why, version: bot.updatedAt });
    else if (kind === "trial") {
      toast.success(`Trying ${bot.name}. It only reads files. Open the chat of this run to see what it would do.`);
    }
    setStarting(null);
  };

  const setEnabled = async (enabled: boolean) => {
    try {
      await updateBot({ botId: bot._id, enabled });
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to change the bot"));
    }
  };

  // Any update ends the pause, so this one changes nothing.
  const allowHandoffs = async (pressed: Element) => {
    if (allowing) return;
    setAllowing(true);
    try {
      await updateBot({ botId: bot._id });
      // The button goes with the pause.
      if (document.activeElement === pressed || document.activeElement === document.body) runButton.current?.focus();
      // The failures that pause hand-offs also switch a bot off, and it takes none while off.
      toast.success(
        bot.enabled
          ? `Other bots can hand work to ${bot.name} again`
          : `Hand-offs to ${bot.name} are allowed again. Switch it on before other bots can hand work to it.`,
      );
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to allow hand-offs"));
    }
    setAllowing(false);
  };

  const remove = async () => {
    try {
      await deleteBot(bot._id);
      deleted.current = true;
      focusHeadingFrom(row.current);
      toast.success(`Deleted ${bot.name}`);
    } catch (error) {
      toast.error(await requestError(error));
    }
  };

  return (
    <li ref={row} className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b px-4 py-4 transition-colors duration-150 last:border-b-0 hover:bg-accent/30 motion-reduce:transition-none sm:px-6 md:px-8">
      <div className="flex min-w-0 flex-1 basis-64 items-center gap-3.5">
        <BotMark mark={markOf(bot.mark)} className={bot.enabled ? undefined : "text-muted-foreground"} />
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-medium text-foreground">{bot.name}</h3>
          <p className="truncate text-sm text-muted-foreground">{bot.instructions.split("\n", 1)[0]}</p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {bot.model.keyId
              ? `Limit: about ${MAX_OWN_KEY_TOKENS_PER_RUN.toLocaleString("en-US")} tokens a run, on your own key`
              : `Limit: about ${bot.creditsPerRun.toLocaleString("en-US")} credits a run, ${bot.creditsPerDay.toLocaleString("en-US")} a day`}
          </p>
        </div>
      </div>

      <p className="flex basis-full flex-wrap items-center gap-x-2 text-xs text-muted-foreground sm:basis-52">
        {bot.lastRun ? (
          <>
            <RunStatus status={bot.lastRun.status} />
            <time dateTime={new Date(bot.lastRun.at).toISOString()} className="tabular-nums">
              {formatRunTime(bot.lastRun.at)}
            </time>
          </>
        ) : (
          "Not run yet"
        )}
      </p>

      <div className="flex flex-1 items-center justify-between gap-4 sm:flex-none">
        <label className="flex w-14 items-center gap-2 text-xs text-muted-foreground">
          <Switch checked={bot.enabled} onCheckedChange={(on) => void setEnabled(on)} aria-label={`${bot.name} enabled`} />
          {bot.enabled ? "On" : "Off"}
        </label>
        <div className="flex flex-wrap items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void run("trial")}
            aria-disabled={off || starting !== null}
            aria-describedby={off ? BOTS_OFF_ID : undefined}
            aria-label={`Try ${bot.name} without changing anything`}
            title="Runs once and only reads files. Uses credits like any run."
            className="aria-disabled:opacity-50"
          >
            {starting === "trial" && <Spinner />}
            Try
          </Button>
          <Button
            ref={runButton}
            variant="outline"
            size="sm"
            onClick={() => void run("run")}
            // Not `disabled`: that would drop keyboard focus off the button.
            aria-disabled={off || starting !== null}
            aria-describedby={off ? BOTS_OFF_ID : undefined}
            aria-label={reason ? `Try again: ${bot.name}` : `Run ${bot.name}`}
            className="min-w-28 aria-disabled:opacity-50"
          >
            {starting === "run" ? <Spinner /> : <PlayIcon aria-hidden="true" />}
            {reason ? "Try again" : "Run"}
          </Button>
          <BotNotes bot={bot} />
          <BotEvents bot={bot} />
          <Button variant="ghost" size="icon-sm" onClick={() => onEdit(bot)} aria-label={`Edit ${bot.name}`}>
            <PencilIcon aria-hidden="true" />
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button ref={deleteButton} variant="ghost" size="icon-sm" aria-label={`Delete ${bot.name}`}>
                <Trash2Icon aria-hidden="true" />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent
              // The bot can be deleted elsewhere while this is open: then there is no button to go back to.
              onCloseAutoFocus={(event) => {
                if (!deleted.current && deleteButton.current?.isConnected) return;
                event.preventDefault();
                focusHeading();
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle className="wrap-anywhere">Delete {bot.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  If it is running, the run is stopped. Its notes and its web address are deleted. Its past runs stay in the list.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => void remove()}>
                  Delete bot
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>

      <ScheduleStatus bot={bot} />
      <BotSuggestions bot={bot} />

      {handoffsPaused(bot) && (
        <div className="flex basis-full flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-warning-surface px-3 py-2">
          <p className="min-w-0 flex-1 basis-60 text-sm text-warning">{HANDOFFS_PAUSED}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={(event) => void allowHandoffs(event.currentTarget)}
            aria-disabled={allowing}
            aria-label={`Allow hand-offs again: ${bot.name}`}
            className="aria-disabled:opacity-50"
          >
            {allowing && <Spinner />}
            Allow hand-offs again
          </Button>
        </div>
      )}

      {reason ? (
        <p role="alert" className="basis-full rounded-md bg-warning-surface px-3 py-2 text-sm text-warning">
          {reason}
        </p>
      ) : (
        autoDisabled && (
          <p className="basis-full text-xs text-muted-foreground">
            Switched off after {FAILURES_TO_DISABLE} failed runs in a row.
          </p>
        )
      )}
    </li>
  );
};
