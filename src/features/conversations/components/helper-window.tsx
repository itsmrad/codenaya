"use client";

import { type ReactNode, useEffect, useId, useRef } from "react";
import { ArrowLeftIcon, ChevronRightIcon } from "lucide-react";

import { Conversation, ConversationContent } from "@/components/ai-elements/conversation";
import { MessageResponse } from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { isTypingTarget } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { closeHelper, type OpenHelper } from "../hooks/use-open-helper";
import { shouldEscapeCancelRun } from "../run-cancel";
import { useChatDraft } from "../store/chat-drafts";
import { helperStatus, type SwarmTask, swarmRowStart, swarmSelfCheckStatus, waitsForHelpers } from "../swarm-status";
import { AgentRun, FileChip, MARGIN } from "./agent-run";
import { UserMessage } from "./chat-message";
import { RunPrompts } from "./chat-notices";
import { ChatViewButtons } from "./chat-view-buttons";
import { HelperStatus, helpersInRun } from "./helper-list";
import { SwarmTaskActions } from "./swarm-task-panel";
import { TranscriptTools } from "./transcript-tools";

/** An owned path can be a folder, which the editor can't open. */
const isFilePath = (path: string) => /\.[^/]+$/.test(path);

const Detail = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex gap-3">
    <dt className="w-16 shrink-0">{name}</dt>
    <dd className="min-w-0 flex-1 text-foreground [overflow-wrap:anywhere]">{children}</dd>
  </div>
);

/** What it runs on, the files that are its own and what its check came to, folded away. */
const HelperDetails = ({ task, ended, onOpenFile }: { task: SwarmTask; ended: boolean; onOpenFile: (path: string) => void }) => {
  // A task that ended during its check never stored a result.
  const check = task.selfCheck === "running" && ended ? "skipped (stopped before it finished)" : task.selfCheck;
  const result = swarmSelfCheckStatus(check);
  return (
    <details className="group/details text-[13px]/5 text-muted-foreground">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        Details
        {result && <span className={cn(result === "failed" && "text-destructive")}>· self-check {result}</span>}
        <ChevronRightIcon aria-hidden className="size-3.5 transition-transform group-open/details:rotate-90 motion-reduce:transition-none" />
      </summary>
      <dl className="mt-2 max-h-60 space-y-2 overflow-y-auto pb-1">
        <Detail name="Files">
          <span className="flex flex-wrap gap-1">
            {task.ownedPaths.map((path) => <FileChip key={path} path={path} full onOpen={isFilePath(path) ? onOpenFile : undefined} />)}
          </span>
        </Detail>
        <Detail name="Model">{task.model}</Detail>
        {result && <Detail name="Self-check">{check?.replace(/^scoped-/, "")}</Detail>}
      </dl>
    </details>
  );
};

const HelperWindow = ({ message, tasks, task, lead, active, onBack, onOpenFile }: {
  message: Doc<"messages">;
  tasks: SwarmTask[];
  task: SwarmTask;
  /** The lead it works for; unset when the run itself called it. */
  lead?: SwarmTask;
  /** False under the window of one of its workers. */
  active: boolean;
  onBack: () => void;
  onOpenFile: (path: string) => void;
}) => {
  const root = useRef<HTMLElement>(null);
  const titleId = useId();
  const keyboardInset = useKeyboardInset();
  const status = helperStatus(task, message.status ?? "completed");
  const live = status === "running" || status === "queued";
  const ended = status === "stopped" || status === "cancelled" ? "cancelled" : "completed";
  return (
    <section
      ref={root}
      aria-labelledby={titleId}
      data-helper-window={task._id}
      className={cn(
        "absolute inset-0 flex flex-col bg-sidebar transition-none",
        active ? "animate-in fade-in-0 slide-in-from-right-3 duration-200 motion-reduce:animate-none" : "invisible",
      )}
    >
      <div className="flex h-13 shrink-0 items-center justify-between gap-2 px-2">
        <Button type="button" size="sm" variant="ghost" title="Back (Esc)" onClick={onBack} className="min-w-0 rounded-sm px-2 text-muted-foreground hover:text-foreground has-[>svg]:px-2 max-md:h-11 pointer-coarse:h-11">
          <ArrowLeftIcon aria-hidden className="size-4" />
          <span className="truncate">Back to {lead?.title ?? "orchestrator"}</span>
        </Button>
        <div className="flex shrink-0 items-center @max-xs:hidden"><ChatViewButtons /></div>
      </div>
      <div className="shrink-0 space-y-1 border-b px-4 pb-3">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} tabIndex={-1} data-helper-title className="min-w-0 text-[15px]/6 font-semibold outline-none [overflow-wrap:anywhere]">{task.title}</h2>
          <span className="flex h-6 shrink-0 items-center"><HelperStatus message={message} task={task} /></span>
        </div>
        <HelperDetails task={task} ended={!live} onOpenFile={onOpenFile} />
      </div>
      <Conversation className="flex flex-1 flex-col" initial="instant">
        <ConversationContent className="gap-5.5 px-4 pt-5.5 pb-4">
          <UserMessage content={task.brief} />
          <div className={cn("flex flex-col gap-3", MARGIN)}>
            {task.steps.length > 0 || status === "running" ? (
              <AgentRun
                steps={task.steps}
                added={helpersInRun(message, tasks, task.steps, task)}
                waitsFor={waitsForHelpers(tasks, message.status ?? "completed", task)}
                status={live ? "processing" : ended}
                startedAt={swarmRowStart(task, status) ?? task._creationTime}
                completedAt={task.endedAt}
                failed={status === "error"}
                onOpenFile={onOpenFile}
              />
            ) : (
              !task.summary && !task.error && <p className="text-sm text-muted-foreground">{live ? "Waiting to start…" : "It never started."}</p>
            )}
            {task.summary && (
              <div data-message-text><MessageResponse className="chat-prose">{task.summary}</MessageResponse></div>
            )}
            {task.error && (
              <p data-message-text className={cn("text-sm [overflow-wrap:anywhere]", status === "error" ? "rounded-sm bg-destructive-surface px-2.75 py-2.25" : "text-muted-foreground")}>{task.error}</p>
            )}
          </div>
        </ConversationContent>
        <TranscriptTools conversationId={null} messages={tasks} panelRef={root} active={active} />
      </Conversation>
      <div className="shrink-0 space-y-2 px-3 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]" style={keyboardInset ? { paddingBottom: keyboardInset } : undefined}>
        {active && <RunPrompts projectId={message.projectId} />}
        <SwarmTaskActions task={task} message={message} />
      </div>
    </section>
  );
};

/** The open helper's window over the chat, and under it its lead's, which keeps its place. */
export const HelperWindows = ({ helper, draftKey, onOpenFile }: {
  helper: OpenHelper;
  /** The draft of the chat underneath. */
  draftKey: string;
  onOpenFile: (path: string) => void;
}) => {
  const { message, tasks, path, back } = helper;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const active = document.activeElement;
      const inWindow = !active || active === document.body || active.closest("[data-helper-window]");
      // In a field Esc must not throw away an answer half written.
      if (!inWindow || isTypingTarget(event.target) || !shouldEscapeCancelRun(event)) return;
      event.preventDefault();
      back();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [back]);

  // Code or an element of the app added to the message: the box it went to is in the chat.
  const { contexts, elements } = useChatDraft(draftKey);
  const attached = contexts.length + elements.length;
  const seen = useRef(attached);
  useEffect(() => {
    if (attached > seen.current) closeHelper();
    seen.current = attached;
  }, [attached]);

  return path.map((task, index) => (
    <HelperWindow
      key={task._id}
      message={message}
      tasks={tasks}
      task={task}
      lead={path[index - 1]}
      active={index === path.length - 1}
      onBack={back}
      onOpenFile={onOpenFile}
    />
  ));
};

/**
 * Moves the focus with the windows: to the name of the one that opened, and back
 * to the line it was opened from.
 */
export const useHelperFocus = (panelRef: { current: HTMLElement | null }, openId: Id<"agentTasks"> | undefined) => {
  const before = useRef<Id<"agentTasks">>(undefined);
  useEffect(() => {
    const from = before.current;
    before.current = openId;
    if (from === openId) return;
    const shown = openId ? document.querySelector(`[data-helper-window="${openId}"]`) : panelRef.current;
    const line = from && shown?.querySelector<HTMLElement>(`[data-helper="${from}"]`);
    (line || shown?.querySelector<HTMLElement>("[data-helper-title]"))?.focus({ preventScroll: true });
  }, [openId, panelRef]);
};
