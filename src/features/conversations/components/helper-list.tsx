"use client";

import { ChevronRightIcon } from "lucide-react";

import { Glyph } from "@/components/glyph/glyph";
import type { GlyphName } from "@/components/glyph/glyphs";
import { useWaitingQuestions } from "@/features/integrations/hooks/use-run-questions";
import { useNow } from "@/hooks/use-now";
import { cn } from "@/lib/utils";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { openHelper } from "../hooks/use-open-helper";
import type { AgentStep } from "../agent-steps";
import { groupSwarmTasks, handedOutAt, HELPER_STATUS_LABELS, helperElapsed, helperStatus, type SwarmTask } from "../swarm-status";
import type { AddedMessage } from "./agent-run";

type Status = ReturnType<typeof helperStatus> | "asking";

const MARKS: Record<Status, { glyph: GlyphName; color: string }> = {
  queued: { glyph: "queued", color: "text-muted-foreground" },
  running: { glyph: "running", color: "text-brand-text" },
  done: { glyph: "done", color: "text-success" },
  error: { glyph: "failed", color: "text-destructive" },
  stopped: { glyph: "stopped", color: "text-muted-foreground" },
  cancelled: { glyph: "stopped", color: "text-muted-foreground" },
  asking: { glyph: "needsYou", color: "text-foreground" },
};

const LABELS: Record<Status, string> = { ...HELPER_STATUS_LABELS, asking: "Needs your answer" };

/**
 * A helper's state and its clock. What is seen is hidden from screen readers:
 * its words change with every second, so whoever shows this says the state itself.
 */
const HelperState = ({ status, elapsed }: { status: Status; elapsed?: string }) => (
  <span aria-hidden className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
    <Glyph name={MARKS[status].glyph} size={15} animate={status === "running"} className={MARKS[status].color} />
    <span className={cn(status === "asking" && "font-medium text-foreground", status === "error" && "text-destructive")}>{LABELS[status]}</span>
    {elapsed && status !== "asking" && <span>{elapsed}</span>}
  </span>
);

/** Where a helper stands, for its own window. */
export const HelperStatus = ({ message, task }: { message: Doc<"messages">; task: SwarmTask }) => {
  const now = useNow(message.status === "processing");
  const status = useHelperStatus(message, now)(task);
  return (
    <>
      <span role="status" className="sr-only">{LABELS[status]}</span>
      <HelperState status={status} elapsed={helperElapsed(task, message, now)} />
    </>
  );
};

/** Reads a helper's state. One whose worker asks needs an answer too, as that worker has no line in the chat. */
const useHelperStatus = (message: Doc<"messages">, now: number) => {
  const asking = new Set<string | undefined>(
    useWaitingQuestions().filter(({ agentTaskId, expiresAt }) => agentTaskId && expiresAt > now).map(({ agentTaskId }) => agentTaskId),
  );
  return (task: SwarmTask, workers: SwarmTask[] = []): Status =>
    [task, ...workers].some(({ _id }) => asking.has(_id)) ? "asking" : helperStatus(task, message.status ?? "completed");
};

const LINE =
  "flex w-full min-w-0 items-center gap-3 px-3 py-2.5 text-left text-[13.5px]/5 outline-none transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring max-md:min-h-11 pointer-coarse:min-h-11 motion-reduce:transition-none";

/** One calm line for something with a window of its own. */
export const HelperLine = ({ title, status, elapsed, note, id, onOpen, className }: {
  title: string;
  status: Status;
  elapsed?: string;
  note?: string;
  /** Where the focus returns to when its window closes. */
  id?: string;
  onOpen: () => void;
  className?: string;
}) => {
  const label = [title, note, LABELS[status]].filter(Boolean).join(", ");
  return (
    <>
      {/* Says a change of state once. The button's own words are hidden: its clock ticks. */}
      <span aria-live="polite" className="sr-only">{`${title}: ${LABELS[status]}`}</span>
      <button type="button" data-helper={id} aria-label={`Open ${label}`} onClick={onOpen} className={cn(LINE, className)}>
        <span aria-hidden className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          {title}
          {note && <span className="text-xs text-muted-foreground"> · {note}</span>}
        </span>
        <HelperState status={status} elapsed={elapsed} />
        <ChevronRightIcon aria-hidden className="-ml-1 size-3.5 shrink-0 text-muted-foreground" />
      </button>
    </>
  );
};

/**
 * The helpers a run called, each a link to its own window. A lead's workers are
 * listed in that lead's window; here it has their number.
 */
export const HelperList = ({ message, tasks, lead, onOpen, showWorkers = false }: {
  message: Doc<"messages">;
  tasks: SwarmTask[];
  /** Lists this lead's workers instead. */
  lead?: SwarmTask;
  onOpen?: () => void;
  /** Lists the workers under their lead as well, for the board. */
  showWorkers?: boolean;
}) => {
  const now = useNow(message.status === "processing");
  const statusOf = useHelperStatus(message, now);
  const groups = groupSwarmTasks(tasks);
  const listed = lead ? (groups.find(({ task }) => task._id === lead._id)?.children ?? []).map((task) => ({ task, children: [] })) : groups;
  if (listed.length === 0) return null;

  const line = (task: SwarmTask, workers: SwarmTask[], className?: string) => (
    <HelperLine
      id={task._id}
      title={task.title}
      note={workers.length > 0 ? `${workers.length} ${workers.length === 1 ? "worker" : "workers"}` : undefined}
      status={statusOf(task, workers)}
      elapsed={helperElapsed(task, message, now)}
      className={className}
      onOpen={() => {
        onOpen?.();
        openHelper(message._id, task._id);
      }}
    />
  );
  return (
    <ul role="list" aria-label={lead ? `Workers of ${lead.title}` : "Helpers"} className="min-w-0 list-none divide-y divide-border overflow-hidden rounded-lg border bg-card">
      {listed.map(({ task, children }) => (
        <li key={task._id}>
          {line(task, children)}
          {showWorkers && children.length > 0 && (
            <ul role="list" aria-label={`Workers of ${task.title}`} className="list-none divide-y divide-border border-t">
              {children.map((worker) => <li key={worker._id}>{line(worker, [], "pl-8")}</li>)}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
};

/** What became of one helper, said where the run heard of it; a click opens its window. */
const HelperNews = ({ message, id, text }: { message: Doc<"messages">; id: Id<"agentTasks">; text: string }) => (
  <button
    type="button"
    onClick={() => openHelper(message._id, id)}
    className="inline-flex max-w-full items-center gap-1 rounded-sm text-left text-[13.5px]/5 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 pointer-coarse:min-h-11 motion-reduce:transition-none"
  >
    <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
    <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
  </button>
);

/** The links to the helpers a run called, or this lead called, and what became of each, for their places between its steps. */
export const helpersInRun = (message: Doc<"messages">, tasks: SwarmTask[] | undefined, steps: AgentStep[], lead?: SwarmTask): AddedMessage[] | undefined => {
  const called = tasks?.filter(({ parentTaskId }) => parentTaskId === lead?.taskId);
  if (!tasks || !called?.length) return undefined;
  return [
    { id: "helpers", at: handedOutAt(steps, called), node: <HelperList message={message} tasks={tasks} lead={lead} /> },
    ...steps.flatMap(({ id, agentTaskId, text = "", startedAt }) =>
      agentTaskId ? [{ id, at: startedAt, node: <HelperNews message={message} id={agentTaskId} text={text} /> }] : []),
  ];
};
