"use client";

import { formatDistanceStrict } from "date-fns";
import { CalendarClockIcon, ForwardIcon, SquareIcon, WebhookIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useChatStore } from "@/features/conversations/store/use-chat-store";

import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../../convex/_generated/api";
import { useBotRuns, useBotsOff } from "../hooks/use-bots";
import { HANDOFF_ENDS, HANDOFF_ONLY_REASONS } from "../refusals";
import { requestError, stopBotChain, stopBotRun } from "../requests";
import { BotMark, RunStatus } from "./bot-look";
import { formatRunTime } from "./bot-row";

type Run = FunctionReturnType<typeof api.botViews.runs>["runs"][number];

const STOPPED_BY = {
  owner: "You stopped it",
  user_message: "Stopped by your message in the project",
  // Also what an empty balance ends a run with, so it names no particular limit.
  limit: "Reached a limit",
};

const howItEnded = ({ status, stoppedBy, error, startedAt, endedAt, nothingToReport }: Run) => {
  if (status === "running") return "Still going";
  if (status === "failed") return error;
  if (status === "stopped") return STOPPED_BY[stoppedBy ?? "owner"];
  if (nothingToReport) return "Nothing to report";
  return startedAt && endedAt ? `Finished in ${formatDistanceStrict(endedAt, startedAt)}` : "Finished";
};

/** What a run handed on to another bot, told on the run that asked. */
const HandoffNote = ({ status, handoff }: { status: Run["status"]; handoff: NonNullable<Run["handoff"]> }) => {
  const { botName, brief, reason = "" } = handoff;
  const refused = handoff.status === "refused";
  const off = useBotsOff();
  return (
    <div className="col-span-full min-w-0 space-y-1 text-xs wrap-anywhere text-muted-foreground md:pl-11">
      <p>
        {refused
          ? `${botName} didn't start. ${reason}`
          : handoff.status === "started"
            ? `Handed work to ${botName}.`
            : off
              ? `${botName} won't start while bots are turned off.`
              : status === "running"
              ? `Will hand work to ${botName} when this run finishes.`
              : `About to start ${botName}.`}
        {refused && !off && reason !== HANDOFF_ENDS.deleted &&
          ` You can try Run on that bot${
            HANDOFF_ONLY_REASONS.has(reason) ? "." : ", but the same reason may stop it."
          } A run by hand doesn't get the brief below.`}
      </p>
      <details>
        <summary className="w-fit cursor-pointer rounded-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden">
          Brief for {botName}
        </summary>
        {/* A model wrote it: plain text only. */}
        <p className="mt-1 rounded-md border bg-well px-3 py-2 whitespace-pre-wrap">{brief}</p>
      </details>
    </div>
  );
};

export const RunRow = ({ run }: { run: Run }) => {
  const row = useRef<HTMLLIElement>(null);
  const [stopping, setStopping] = useState(false);
  const at = run.startedAt ?? run._creationTime;
  const router = useRouter();
  const selectConversation = useChatStore((state) => state.selectConversation);
  // A run that never started has no chat, and one of a deleted project none to open.
  const chat = run.projectName === null ? undefined : run.conversationId;

  // A completed run has no Stop, but its hand-off may still start the next bot.
  const action =
    run.status === "running"
      ? { label: "Stop", send: stopBotRun }
      : run.handoff?.status === "waiting" ? { label: "Stop chain", send: stopBotChain } : null;

  const stop = async (send: typeof stopBotRun, pressed: Element) => {
    if (stopping) return;
    setStopping(true);
    try {
      await send(run._id);
      // The button goes once the list hears of it.
      if (document.activeElement === pressed || document.activeElement === document.body) row.current?.focus();
    } catch (error) {
      toast.error(await requestError(error));
    } finally {
      setStopping(false);
    }
  };

  return (
    <li
      ref={row}
      tabIndex={-1}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b px-4 py-3.5 outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-6 md:grid-cols-[minmax(0,1.2fr)_7.5rem_7rem_minmax(0,1.4fr)_7rem] md:px-8"
    >
      <div className="col-span-2 flex min-w-0 items-center gap-3 md:col-span-1">
        <BotMark mark={run.mark} className="size-8" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{run.botName}</p>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {run.projectName === null ? (
              <span className="truncate">Deleted project</span>
            ) : (
              <Link
                href={`/projects/${run.projectId}`}
                className="min-w-0 truncate rounded-sm text-brand-text underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
              >
                {run.projectName}
              </Link>
            )}
            {run.trial && <span className="shrink-0">Trial, changes nothing</span>}
            {run.trigger === "schedule" && (
              <span className="inline-flex shrink-0 items-center gap-1">
                <CalendarClockIcon aria-hidden="true" className="size-3" />
                {run.suggests ? "Looked around" : "Scheduled"}
              </span>
            )}
            {run.trigger === "event" && (
              <span className="inline-flex shrink-0 items-center gap-1">
                <WebhookIcon aria-hidden="true" className="size-3" />
                Started by an event
              </span>
            )}
            {run.trigger === "handoff" && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <ForwardIcon aria-hidden="true" className="size-3 shrink-0" />
                <span className="truncate">{run.sentBy ? `Handed over by ${run.sentBy}` : "Handed over"}</span>
              </span>
            )}
          </p>
        </div>
      </div>
      <div className="flex text-xs">
        <RunStatus status={run.status} />
      </div>
      <time dateTime={new Date(at).toISOString()} className="text-right text-xs text-muted-foreground tabular-nums md:text-left">
        {formatRunTime(at)}
      </time>
      <div className="min-w-0 text-xs break-words text-muted-foreground">
        <p>{howItEnded(run)}</p>
        {chat && (
          <Button
            variant="link"
            size="sm"
            aria-label={`Open the chat of ${run.botName}`}
            className="h-auto min-h-7 px-0 text-xs text-brand-text pointer-coarse:min-h-11"
            onClick={() => {
              selectConversation(run.projectId, chat);
              router.push(`/projects/${run.projectId}`);
            }}
          >
            Open chat
          </Button>
        )}
      </div>
      <div className="justify-self-end">
        {action && (
          <Button
            variant="outline"
            size="sm"
            onClick={(event) => void stop(action.send, event.currentTarget)}
            // Not `disabled`: that would drop keyboard focus off the button.
            aria-disabled={stopping}
            aria-label={action.label === "Stop" ? `Stop ${run.botName}` : `Stop chain: ${run.botName}`}
            className="aria-disabled:opacity-50"
          >
            {stopping ? <Spinner /> : <SquareIcon aria-hidden="true" className="fill-current" />}
            {action.label}
          </Button>
        )}
      </div>
      {run.handoff && <HandoffNote status={run.status} handoff={run.handoff} />}
    </li>
  );
};

/** Every bot run of the account, newest first, a page at a time. */
export const RunList = () => {
  const off = useBotsOff();
  // The `before` of each older page opened; none is the newest page, which stays live.
  const [cursors, setCursors] = useState<number[]>([]);
  const loaded = useBotRuns(cursors.at(-1));
  // The last page in hand stays up while the next loads, so focus and scroll stay put.
  const [kept, setKept] = useState(loaded);
  if (loaded && loaded !== kept) setKept(loaded);
  const page = loaded ?? kept;

  if (!page) {
    return (
      <div className="space-y-3 px-4 py-5 sm:px-6 md:px-8" aria-busy="true" aria-label="Loading runs">
        <Skeleton className="h-8" />
        <Skeleton className="h-8" />
        <Skeleton className="h-8" />
      </div>
    );
  }

  const { olderThan } = page;
  const loading = !loaded;
  const noNewer = loading || cursors.length === 0;
  const noOlder = loading || olderThan === null;
  return (
    <>
      {page.runs.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">
          {off ? "No runs yet." : "No runs yet. Press Run on a bot and it shows up here."}
        </p>
      ) : (
        <ul aria-busy={loading}>
          {page.runs.map((run) => (
            <RunRow key={run._id} run={run} />
          ))}
        </ul>
      )}
      {(loading || cursors.length > 0 || olderThan !== null) && (
        <nav aria-label="Run pages" className="flex justify-between px-4 py-3 sm:px-6 md:px-8">
          {/* Not `disabled`: that would drop keyboard focus off the button. */}
          <Button
            variant="ghost"
            size="sm"
            aria-disabled={noNewer}
            className="aria-disabled:opacity-50"
            onClick={() => !noNewer && setCursors(cursors.slice(0, -1))}
          >
            Newer
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-disabled={noOlder}
            className="aria-disabled:opacity-50"
            onClick={() => !noOlder && olderThan !== null && setCursors([...cursors, olderThan])}
          >
            Older
          </Button>
        </nav>
      )}
    </>
  );
};
