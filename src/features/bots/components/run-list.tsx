"use client";

import { formatDistanceStrict } from "date-fns";
import { CalendarClockIcon, SquareIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";

import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../../convex/_generated/api";
import { useBotRuns } from "../hooks/use-bots";
import { requestError, stopBotRun } from "../requests";
import { BotMark, RunStatus } from "./bot-look";
import { formatRunTime } from "./bot-row";

type Run = FunctionReturnType<typeof api.botViews.runs>["runs"][number];

const STOPPED_BY = {
  owner: "You stopped it",
  user_message: "Stopped by your message in the project",
  // Also what an empty balance ends a run with, so it names no particular limit.
  limit: "Reached a limit",
};

const howItEnded = ({ status, stoppedBy, error, startedAt, endedAt }: Run) => {
  if (status === "running") return "Still going";
  if (status === "failed") return error;
  if (status === "stopped") return STOPPED_BY[stoppedBy ?? "owner"];
  return startedAt && endedAt ? `Finished in ${formatDistanceStrict(endedAt, startedAt)}` : "Finished";
};

export const RunRow = ({ run }: { run: Run }) => {
  const [stopping, setStopping] = useState(false);
  const at = run.startedAt ?? run._creationTime;

  const stop = async () => {
    setStopping(true);
    try {
      await stopBotRun(run._id);
    } catch (error) {
      toast.error(await requestError(error));
    } finally {
      setStopping(false);
    }
  };

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b px-4 py-3.5 sm:px-6 md:grid-cols-[minmax(0,1.2fr)_7.5rem_7rem_minmax(0,1.4fr)_5.5rem] md:px-8">
      <div className="col-span-2 flex min-w-0 items-center gap-3 md:col-span-1">
        <BotMark mark={run.mark} className="size-8" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-foreground">{run.botName}</p>
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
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
            {run.trigger === "schedule" && (
              <span className="inline-flex shrink-0 items-center gap-1">
                <CalendarClockIcon aria-hidden="true" className="size-3" />
                Scheduled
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
      <p className="min-w-0 text-xs break-words text-muted-foreground">{howItEnded(run)}</p>
      <div className="justify-self-end">
        {run.status === "running" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void stop()}
            disabled={stopping}
            aria-label={`Stop ${run.botName}`}
          >
            {stopping ? <Spinner /> : <SquareIcon aria-hidden="true" className="fill-current" />}
            Stop
          </Button>
        )}
      </div>
    </li>
  );
};

/** Every bot run of the account, newest first, a page at a time. */
export const RunList = () => {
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
          No runs yet. Press Run on a bot and it shows up here.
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
