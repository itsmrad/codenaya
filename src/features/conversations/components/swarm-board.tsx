"use client";

import { ChevronRightIcon, UsersIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { runWrittenPaths } from "../agent-steps";
import { groupSwarmTasks, type SwarmTask, swarmElapsed, swarmHeader, swarmRowStart, swarmSelfCheckStatus, swarmSoloReason, swarmTaskStatus } from "../swarm-status";
import { AgentRunLog, FileChip } from "./agent-run";
import { SwarmTaskActions, SwarmTaskBrief } from "./swarm-task-panel";

const STATUS_LABELS = {
  queued: "Queued",
  running: "Running",
  done: "Done",
  error: "Error",
  stopped: "Stopped",
  cancelled: "Cancelled",
};

const ROLE_LABELS = { orchestrator: "Orchestrator", worker: "Worker", "sub-orchestrator": "Sub-orchestrator" };

/** The parent run's own status, as a board row. */
const PARENT_STATUS = { processing: "running", completed: "done", cancelled: "cancelled" } as const;

const SwarmRow = ({
  task, parent, now, onOpenFile, defaultOpen, nested, children,
}: {
  task: Omit<SwarmTask, "role" | "status"> & {
    role: SwarmTask["role"] | "orchestrator";
    status: SwarmTask["status"] | "cancelled";
  };
  parent: Doc<"messages">;
  now: number;
  onOpenFile?: (path: string) => void;
  defaultOpen?: boolean;
  /** A worker under a lead: the list's guide line replaces the top divider. */
  nested?: boolean;
  children?: ReactNode;
}) => {
  const status = task.stoppedByUser ? "stopped" : swarmTaskStatus(task.status, parent.status ?? "completed");
  // The orchestrator's row is the run itself: no brief, and the chat's own Stop.
  const { _id, brief, ownedPaths, role: taskRole, status: taskStatus } = task;
  const helper = _id && brief !== undefined && ownedPaths && taskRole !== "orchestrator" && taskStatus !== "cancelled"
    ? { _id, brief, ownedPaths, role: taskRole, status: taskStatus, title: task.title, stoppedByUser: task.stoppedByUser }
    : undefined;
  const paths = runWrittenPaths(task.steps);
  const startedAt = swarmRowStart(task, status);
  const end = task.endedAt ?? (status === "running" || status === "queued" ? now : parent.completedAt ?? task.updatedAt);
  const role = ROLE_LABELS[task.role];
  const selfCheck = task.role === "worker" ? swarmSelfCheckStatus(task.selfCheck) : undefined;
  const label = `${task.title}, ${STATUS_LABELS[status]}`;
  return (
    <Collapsible defaultOpen={defaultOpen} className={cn("min-w-0", !nested && "border-t border-border")}>
      {/* Announces status changes only; the button's name stays stable while its clock ticks. */}
      <span aria-live="polite" className="sr-only">{label}</span>
      <CollapsibleTrigger aria-label={`${role}: ${label}${selfCheck ? `, self-check ${selfCheck}` : ""}`} className={cn("group/swarm flex w-full min-w-0 items-start gap-2 p-3 text-left outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none", nested && "rounded-md")}>
        <ChevronRightIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/swarm:rotate-90 motion-reduce:transition-none" />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <Badge variant="outline" className="shrink-0 text-[10px] font-medium">{role}</Badge>
            <span className="min-w-0 truncate text-[11px] text-muted-foreground" title={task.model}>{task.model}</span>
          </span>
          <span className="text-[13px] leading-5 [overflow-wrap:anywhere]">{task.title}</span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
            <span className={cn("inline-flex items-center gap-1", status === "error" && "text-destructive")}>
              <span aria-hidden className={cn("size-1.5 rounded-full bg-current", status === "running" && "animate-pulse motion-reduce:animate-none")} />
              {STATUS_LABELS[status]}
            </span>
            {startedAt !== undefined && <span className="font-mono tabular-nums">{swarmElapsed(startedAt, end)}</span>}
            <span>· {paths.length} {paths.length === 1 ? "file" : "files"} touched</span>
            {selfCheck && <Badge variant="outline" className={cn("text-[10px] font-normal", selfCheck === "failed" && "border-destructive/50 text-destructive")} title={task.selfCheck}>Self-check {selfCheck}</Badge>}
          </span>
          {paths.length > 0 && (
            <span className="flex min-w-0 flex-wrap items-center gap-1">
              {paths.slice(0, 3).map((path) => <FileChip key={path} path={path} full />)}
              {paths.length > 3 && <span className="inline-flex h-5.5 items-center px-1 text-xs text-muted-foreground">+{paths.length - 3} more</span>}
            </span>
          )}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down motion-reduce:animate-none">
        <div className="space-y-2 px-2 pb-3 pt-1">
          {helper && <SwarmTaskBrief task={helper} onOpenFile={onOpenFile} />}
          {children ?? <AgentRunLog steps={task.steps} live={status === "running"} failed={status === "error"} onOpenFile={onOpenFile} />}
          {task.steps.length === 0 && <p className="pr-2 pl-10 text-xs text-muted-foreground">{status === "queued" || status === "running" ? (task.role === "worker" ? "Starting…" : "Planning…") : "No activity recorded"}</p>}
          {selfCheck && <p className="pr-2 pl-10 text-xs text-muted-foreground [overflow-wrap:anywhere]">Self-check: {task.selfCheck}</p>}
          {task.summary && <p className="pr-2 pl-10 text-xs text-muted-foreground [overflow-wrap:anywhere]">{task.summary}</p>}
          {task.error && <p className={cn("pr-2 pl-10 text-xs [overflow-wrap:anywhere]", status === "stopped" ? "text-muted-foreground" : "text-destructive")}>{task.error}</p>}
          {helper && <SwarmTaskActions task={helper} message={parent} />}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
};

/** The parent run is first; nested lists announce each lead's workers. */
export const SwarmBoard = ({ message, tasks, onOpenFile, children }: {
  message: Doc<"messages">;
  tasks: SwarmTask[] | undefined;
  onOpenFile?: (path: string) => void;
  children?: ReactNode;
}) => {
  const live = message.status === "processing";
  const now = useNow(live);
  const endedAt = live ? now : message.completedAt ?? Math.max(message._creationTime, ...(tasks ?? []).map((task) => task.endedAt ?? task.updatedAt));
  const orchestrator = {
    taskId: "orchestrator", role: "orchestrator" as const, title: "Coordinate the build",
    model: message.runModel?.label ?? "Run model",
    status: PARENT_STATUS[message.status ?? "completed"],
    steps: message.steps ?? [], startedAt: message._creationTime,
    endedAt: live ? undefined : endedAt, updatedAt: endedAt,
  };
  return (
    <section aria-label="Swarm board" className="@container min-w-0 overflow-hidden rounded-xl border border-border bg-card/60">
      <h3 className="flex items-center gap-2 px-3 py-2.5 text-xs font-medium">
        <UsersIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="leading-5">{tasks === undefined ? "Swarm · Loading workers…" : swarmHeader(tasks, message._creationTime, endedAt, swarmSoloReason(message.steps ?? [], live), message.steps ?? [])}</span>
      </h3>
      <ul role="list" className="min-w-0 list-none">
        {/* Open by default: the parent run keeps its revert and fix actions in view. */}
        <li><SwarmRow task={orchestrator} parent={message} now={now} onOpenFile={onOpenFile} defaultOpen>{children}</SwarmRow></li>
        {groupSwarmTasks(tasks ?? []).map(({ task, children: workers }) => (
          <li key={task.taskId}>
            <SwarmRow task={task} parent={message} now={now} onOpenFile={onOpenFile} />
            {workers.length > 0 && (
              <ul role="list" aria-label={`${task.title} workers`} className="mb-2 ml-[19px] mr-2 min-w-0 list-none space-y-0.5 border-l border-border pl-1">
                {workers.map((worker) => <li key={worker.taskId}><SwarmRow task={worker} parent={message} now={now} onOpenFile={onOpenFile} nested /></li>)}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};
