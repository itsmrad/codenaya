"use client";

import { formatDuration } from "@/lib/format-duration";
import { useNow } from "@/hooks/use-now";

import { type ComponentProps, type CSSProperties, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ChevronRightIcon } from "lucide-react";

import { MessageResponse } from "@/components/ai-elements/message";
import { Glyph } from "@/components/glyph/glyph";
import type { GlyphName } from "@/components/glyph/glyphs";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { useOpenedOnce } from "@/hooks/use-opened-once";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import {
  type AgentStep,
  FILE_WRITE_TOOLS,
  closeOpenSteps,
  fixedBuildErrors,
  previewErrorsNote,
  runWaitHint,
  runWrittenPaths,
} from "../agent-steps";
import { type BuildCheckScope, lastCheckScope } from "../build-check-scope";
import { useRunChanges } from "../hooks/use-checkpoints";
import { useLiveText } from "../hooks/use-conversations";
import { useQuietChat } from "../hooks/use-quiet-chat";
import { useReconnecting } from "../hooks/use-reconnecting";
import { type RunRow, type StepLine, basename, changedCount, changedFiles, commandCount, currentLabel, failedStep, lineLabel, quietRows, rows } from "../run-rows";
import { RunCost } from "./run-cost";
import { totalDelta } from "./run-delta";
import { ProofPointList } from "./proof-point-list";
import { RunTodoList } from "./run-todo-list";
import { type Todo, liveTodoProgress } from "../run-todos";
import type { ProofPoint } from "../proof-points";
import { watchWideBlocks } from "../wide-blocks";

export { liveStepLabel } from "../run-rows";

// These stay out of the page until they are opened.
const RunDiffDialog = dynamic(() => import("./run-diff-dialog").then((mod) => mod.RunDiffDialog), { ssr: false });
const RunReviewDialog = dynamic(() => import("./run-review-dialog").then((mod) => mod.RunReviewDialog), { ssr: false });
const RunTourDialog = dynamic(() => import("./run-tour-dialog").then((mod) => mod.RunTourDialog), { ssr: false });

/**
 * The agent speaks from a margin: a glyph stands there for what is done, failed or live,
 * and the words stand clear of it. `MARGIN` makes the room, `MarkGlyph` fills it.
 */
export const MARGIN = "pl-10";

const MarkGlyph = ({ name, animate, className }: { name: GlyphName; animate?: boolean; className?: string }) => (
  <Glyph name={name} size={25} animate={animate} className={cn("absolute top-0 -left-10", className)} />
);

const liveGlyph = (tool = ""): GlyphName =>
  FILE_WRITE_TOOLS.has(tool) ? "writing" : tool === "readFiles" || tool === "listFiles" || tool === "searchFiles" ? "reading" : tool ? "running" : "thinking";

/** Shared by every file chip so run logs, a helper's files and changed files read alike. */
const CHIP = "inline-flex h-6 min-w-0 items-center rounded-[6px] bg-muted px-2 text-xs";

interface FileChipProps {
  path: string;
  onOpen?: (path: string) => void;
  /** A skill, URL or env var name rather than a project file. */
  label?: boolean;
  /** Show the whole path, for a helper's own files. */
  full?: boolean;
}

export const FileChip = ({ path, onOpen, label = false, full = false }: FileChipProps) => {
  const className = cn(
    CHIP,
    full ? "max-w-full" : "max-w-[55%] @sm:max-w-[60%]",
    label ? "font-sans" : "font-mono",
  );
  const name = <span className="truncate">{label || full ? path : basename(path)}</span>;
  return onOpen ? (
    <button
      type="button"
      title={path}
      onClick={() => onOpen(path)}
      className={cn(className, "transition-colors duration-150 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none")}
    >
      {name}
    </button>
  ) : (
    <span title={path} className={className}>
      {name}
    </span>
  );
};

/** Chips shown before a long list collapses into "+N more". */
const CHIP_LIMIT = 6;

/** Tools whose targets are not project files: their chips never open. */
const NON_FILE_TOOLS = new Set(["searchFiles", "scrapeUrls", "setEnvVar", "setEnvVarFromRef", "requestEnvVar", "loadSkill", "checkBuild", "delegateTasks", "tellMeWhen"]);

const isFileTool = (tool = "") => !NON_FILE_TOOLS.has(tool) && !tool.includes("__");

const Targets = ({
  row,
  onOpenFile,
}: {
  row: StepLine;
  onOpenFile?: (path: string) => void;
}) => {
  const [expanded, setExpanded] = useState(false);
  const { tool } = row.step;
  const files = isFileTool(tool);
  const open = files && tool !== "deleteFiles" ? onOpenFile : undefined;
  if (tool === "delegateTasks") return null;
  if (tool === "renameFile" && row.targets.length === 2) {
    return (
      <>
        <FileChip path={row.targets[0]} />
        <span className="text-muted-foreground">→</span>
        <FileChip path={row.targets[1]} />
      </>
    );
  }
  const visible = expanded ? row.targets : row.targets.slice(0, CHIP_LIMIT);
  const more = row.targets.length - visible.length;
  return (
    <>
      {visible.map((target, index) => (
        <FileChip key={`${target}-${index}`} path={target} onOpen={open} label={!files} />
      ))}
      {more > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="h-6 rounded-[6px] px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          +{more} more
        </button>
      )}
    </>
  );
};

/** A quiet line of finished work that unfolds. */
const STEP_LINE = "flex min-h-6.5 max-w-full items-center gap-1.5 rounded-sm text-left text-[13.5px] text-muted-foreground max-md:min-h-11";
const STEP_BUTTON = cn(STEP_LINE, "group/step w-full outline-none transition-colors duration-150 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none");
const STEP_CHEVRON = "size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none";

const ThinkingRow = ({ step, onOpenChange }: { step: AgentStep; onOpenChange?: (open: boolean) => void }) => {
  const [expanded, setExpanded] = useState(false);
  const text = step.text ?? "";
  return (
    <Collapsible onOpenChange={onOpenChange}>
      <CollapsibleTrigger className={STEP_BUTTON}>
        <span>
          {step.endedAt ? `Thought for ${formatDuration(step.endedAt - step.startedAt)}` : "Thought"}
        </span>
        <ChevronRightIcon className={cn(STEP_CHEVRON, "group-data-[state=open]/step:rotate-90")} />
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down motion-reduce:animate-none">
        <div className="my-1 border-l border-border pl-3">
          <p
            className={cn(
              "whitespace-pre-wrap break-words text-[13px] leading-relaxed text-muted-foreground",
              !expanded && "line-clamp-10",
            )}
          >
            {text}
          </p>
          {!expanded && text.split("\n").length + text.length / 60 > 10 && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="mt-1 text-xs text-muted-foreground hover:text-foreground"
            >
              Show more
            </button>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
};

/** Stagger between rows arriving in the same update, capped so a burst of
 *  steps doesn't trail in behind the run. */
const staggerDelay = (index: number, step: number) => `${Math.min(index, 5) * step}ms`;

const StepRow = ({
  row,
  live = false,
  onOpenFile,
  onOpenChange,
}: {
  row: StepLine;
  /** The step is still running. */
  live?: boolean;
  onOpenFile?: (path: string) => void;
  /** The user opened or closed the row's reasoning. */
  onOpenChange?: (open: boolean) => void;
}) => {
  const [errorExpanded, setErrorExpanded] = useState(false);

  if (row.step.kind === "thinking") return <ThinkingRow step={row.step} onOpenChange={onOpenChange} />;
  const failed = failedStep(row.step);
  const marked = live || failed;
  return (
    <div className={cn("relative", marked && "my-5.5 first:mt-0 last:mb-0")}>
      {live && <MarkGlyph name={liveGlyph(row.step.tool)} animate className="text-brand-text" />}
      {failed && <MarkGlyph name="failed" className="text-destructive" />}
      <div
        className={cn(
          "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1",
          marked ? "min-h-6.25 text-sm font-semibold" : "min-h-6.5 py-px text-[13.5px] text-muted-foreground",
          live && "text-brand-text",
          failed && "text-destructive",
        )}
      >
        <span className="shrink-0">{lineLabel(row, live)}</span>
        <Targets row={row} onOpenFile={onOpenFile} />
      </div>
      {failed && row.step.error && (
        // A button so touch and keyboard users can expand the full error;
        // `title` stays for mouse users.
        <button
          type="button"
          aria-expanded={errorExpanded}
          onClick={() => setErrorExpanded((expanded) => !expanded)}
          title={row.step.error}
          className="mt-1.25 block w-full rounded-sm bg-destructive-surface px-2.75 py-2.25 text-left font-mono text-xs/[18px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className={cn("whitespace-pre-wrap [overflow-wrap:anywhere]", !errorExpanded && "line-clamp-3")}>{row.step.error}</span>
        </button>
      )}
    </div>
  );
};

/**
 * A stretch of work: one summary line that unfolds to its steps. Failed steps
 * stay in view when it is folded. Folded while the run goes; in an ended run,
 * which is folded as a whole, one click shows every step.
 */
const WorkRow = ({
  lines,
  summary,
  duration,
  live,
  onOpenFile,
}: {
  lines: StepLine[];
  summary: string;
  duration: string;
  live: boolean;
  onOpenFile?: (path: string) => void;
}) => {
  const [open, setOpen] = useState(!live);
  const single = lines.length === 1;
  return (
    <>
      {!single && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className={STEP_BUTTON}
        >
          <span className="min-w-0">{summary}</span>
          <ChevronRightIcon className={cn(STEP_CHEVRON, open && "rotate-90")} />{" "}
          <span className="ml-auto shrink-0 text-[13px] tabular-nums">{duration}</span>
        </button>
      )}
      {lines
        .filter((line) => single || open || failedStep(line.step))
        .map((line) => (
          // Reasoning opened while it is alone stays in view when the next step makes a fold of the two.
          <StepRow key={line.key} row={line} onOpenFile={onOpenFile} onOpenChange={single ? setOpen : undefined} />
        ))}
    </>
  );
};

const RunRowView = ({
  row,
  added,
  live,
  entryIndex,
  onOpenFile,
}: {
  row: RunRow;
  added?: AddedMessage[];
  live: boolean;
  /** Position within the batch of rows that just arrived; unset for rows
   *  already there when the run mounted (history never re-animates). */
  entryIndex?: number;
  onOpenFile?: (path: string) => void;
}) => {
  // Decided once, on mount: later batches must not restart this row's entry.
  const [entry] = useState<CSSProperties | undefined>(() =>
    entryIndex === undefined ? undefined : { animationDelay: staggerDelay(entryIndex, 60) },
  );
  return (
    <div
      ref={row.kind === "words" ? watchWideBlocks : undefined}
      className={cn(
        // Words start a new thought; the work they announce follows close.
        (row.kind === "words" || row.kind === "added") && "mt-5.5 mb-1.5 first:mt-0 last:mb-0",
        entry && "animate-fade-up motion-reduce:animate-none",
      )}
      style={entry}
    >
      {row.kind === "words" ? (
        <MessageResponse className="chat-prose">{row.text}</MessageResponse>
      ) : row.kind === "added" ? (
        added?.find(({ id }) => id === row.key)?.node
      ) : row.kind === "work" ? (
        <WorkRow lines={row.lines} summary={row.summary} duration={row.duration} live={live} onOpenFile={onOpenFile} />
      ) : row.line ? (
        <StepRow row={row.line} live onOpenFile={onOpenFile} />
      ) : null}
    </div>
  );
};

/** A run's rows, without its header. */
export const AgentRunLog = ({
  list,
  newFrom = Infinity,
  ...row
}: {
  list: RunRow[];
  /** Rows from here on just arrived, and fade up. */
  newFrom?: number;
} & Pick<ComponentProps<typeof RunRowView>, "added" | "live" | "onOpenFile">) => (
  <div>
    {list.map((entry, index) => (
      <RunRowView key={entry.key} row={entry} entryIndex={index >= newFrom ? index - newFrom : undefined} {...row} />
    ))}
  </div>
);

/** Changed-file chips shown before the rest collapse into "+N more". */
const CHANGED_LIMIT = 4;

/**
 * What a finished run wrote, one chip per file. `animate` pops the chips in
 * when the run settles in front of the user, not when history loads.
 */
const ChangedFiles = ({
  paths,
  animate,
  onOpenFile,
  delta,
  onReview,
  onExplain,
  onSecondOpinion,
  note,
  outcome,
}: {
  paths: string[];
  animate: boolean;
  onOpenFile?: (path: string) => void;
  /** The run's line counts, once its diff is known (#225). */
  delta?: { additions: number; deletions: number };
  /** Opens the run's diff. */
  onReview?: () => void;
  /** Opens the run's tour. */
  onExplain?: () => void;
  /** Opens the review by another model. */
  onSecondOpinion?: () => void;
  /** Why the run has no diff to review. */
  note?: string;
  /** What the run came to, in a word. */
  outcome?: ReactNode;
}) => {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? paths : paths.slice(0, CHANGED_LIMIT);
  const more = paths.length - visible.length;
  return (
    <>
      {paths.length > 0 && (
        <div data-slot="changed-files" className="mt-2.25 flex flex-wrap gap-1.5">
          {visible.map((path, index) => (
            <button
              key={path}
              type="button"
              title={path}
              disabled={!onOpenFile}
              onClick={() => onOpenFile?.(path)}
              className={cn(
                CHIP,
                "max-w-full font-mono transition-colors duration-150 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:hover:bg-muted motion-reduce:transition-none",
                animate &&
                  "animate-in fade-in-0 zoom-in-95 fill-mode-both duration-250 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:animate-none",
              )}
              style={animate ? { animationDelay: staggerDelay(index, 80) } : undefined}
            >
              <span className="truncate">{basename(path)}</span>
            </button>
          ))}
          {more > 0 && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="h-6 rounded-[6px] px-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              +{more} more
            </button>
          )}
        </div>
      )}
      <div className="mt-2.25 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px]/[19px] text-muted-foreground empty:hidden">
        {onReview && (
          <button
            type="button"
            onClick={onReview}
            className="group/review relative inline-flex items-baseline gap-1.75 rounded-sm font-medium text-brand-text outline-none after:absolute after:inset-x-0 after:-top-2 after:-bottom-4.25 focus-visible:ring-2 focus-visible:ring-ring md:after:hidden"
          >
            <span className="group-hover/review:underline">Review changes</span>{" "}
            {delta && <span className="font-mono text-xs tabular-nums">+{delta.additions} −{delta.deletions}</span>}
          </button>
        )}
        {[
          { label: "Explain changes", open: onExplain },
          { label: "Second opinion", open: onSecondOpinion },
        ].map(({ label, open }) => open && (
          <button
            key={label}
            type="button"
            onClick={open}
            className="relative rounded-sm font-medium text-brand-text outline-none after:absolute after:inset-x-0 after:-top-2 after:-bottom-4.25 hover:underline focus-visible:ring-2 focus-visible:ring-ring md:after:hidden"
          >
            {label}
          </button>
        ))}
        {note && <span>{note}</span>}
        {outcome}
      </div>
    </>
  );
};

/** What the run's last check looked at and what is left for the user to try. */
const CheckScope = ({ checked, notChecked }: BuildCheckScope) => (
  <div className="mt-2.25 space-y-0.5 text-[13px]/[19px] text-muted-foreground">
    {checked.length > 0 && <p><span className="font-medium">Checked:</span> {checked.join(", ")}</p>}
    <p><span className="font-medium">Not checked:</span> {notChecked.join(", ")}</p>
  </div>
);

/** What stands between the steps of a run: a message the user added, when the agent read it, or the helpers it called. */
export interface AddedMessage {
  id: string;
  at: number;
  node: ReactNode;
}

interface AgentRunProps {
  steps: AgentStep[];
  /** The run's task checklist, when it made one (#257). */
  todos?: Todo[];
  /** What it has to prove, shown in place of the checklist (#348). */
  proofPoints?: ProofPoint[];
  /** The picture of each point, and whether a failed one can be sent back to the agent. */
  proofPictureUrls?: (string | null)[];
  canFixPoints?: boolean;
  /** Whether the points were tried in the app at all. */
  proofTried?: boolean;
  /** Oldest first. In their places while the run is open, under its summary when it is folded. */
  added?: AddedMessage[];
  /** Who works while the agent itself does nothing. */
  waitsFor?: string;
  status: "processing" | "completed" | "cancelled";
  startedAt: number;
  completedAt?: number;
  /** "Provider · model" the run used, when recorded. */
  model?: string;
  /** The run failed rather than answering, so a step it left open failed too. */
  failed?: boolean;
  onOpenFile?: (path: string) => void;
  /**
   * What the open preview reports, for the latest run only (#223). `sending`:
   * a fix message is queued or in flight, so Fix waits.
   */
  previewErrors?: { count: number; fix: (() => void) | null; sending?: boolean };
  /**
   * The checkpoint taken before this run, which its diff is read from (#225).
   * Null once it was pruned; undefined while checkpoints load.
   */
  checkpointId?: Id<"checkpoints"> | null;
  /** What the run came to, in a word, beside "Review changes". */
  outcome?: ReactNode;
  /** An agent run is in progress, so files can't be reverted. */
  revertDisabled?: boolean;
  /** The run's message, for its cost once it finishes (#526). */
  messageId?: Id<"messages">;
  /** With `messageId`, says when a live run is writing its text. */
  projectId?: Id<"projects">;
}

/**
 * What a live run is doing. Apart from the card, so text being written, which
 * changes several times a second, re-renders only this.
 */
const LiveLabel = ({
  line,
  reply,
  progress,
  waitsFor,
}: {
  /** "Step 3 of 6 · …" from the run's checklist, shown in place of the step. */
  progress: string | null;
  line: StepLine | null;
  reply: { projectId: Id<"projects">; messageId: Id<"messages"> } | null;
  waitsFor?: string;
}) => {
  const writing = Boolean(useLiveText(line || progress ? null : reply)?.text);
  return (
    <span className="min-w-0 truncate">
      {/* The glyph beside it moves; the dots would say the same again. */}
      {progress ?? (line ? currentLabel(line).replace(/…$/, "") : writing ? "Writing…" : waitsFor ? `Waiting for ${waitsFor}…` : currentLabel(line))}
    </span>
  );
};

/**
 * One assistant turn's agent activity: a single collapsible block, live while
 * the run is going and collapsed to a one-line summary once it finishes.
 */
export const AgentRun = ({
  steps: recordedSteps,
  todos = [],
  proofPoints = [],
  proofPictureUrls,
  canFixPoints = false,
  proofTried,
  added = [],
  waitsFor,
  status,
  startedAt,
  completedAt,
  model,
  failed = false,
  onOpenFile,
  previewErrors,
  checkpointId,
  outcome,
  revertDisabled = false,
  messageId,
  projectId,
}: AgentRunProps) => {
  const live = status === "processing";
  // Replies stored before endings closed their steps can still have open ones.
  const steps = live ? recordedSteps : closeOpenSteps(recordedSteps, failed);
  const [open, setOpen] = useState(live);
  const toggled = useRef(false);
  const now = useNow(live);
  const reconnecting = useReconnecting(live);
  // Mounted mid-run: it settles in front of the user, so the summary and
  // changed files animate in. A finished run loaded from history doesn't.
  const [startedLive] = useState(live);

  // Collapse shortly after the run ends, unless the user took control.
  useEffect(() => {
    if (live || toggled.current) return;
    const timer = setTimeout(() => {
      if (!toggled.current) setOpen(false);
    }, 600);
    return () => clearTimeout(timer);
  }, [live]);

  const { quiet } = useQuietChat();
  const recorded = rows({ steps, added }, live);
  const all = quiet ? quietRows(recorded) : recorded;
  // The header shows the current step.
  const current = all.find((row) => row.kind === "current");
  const list = all.filter((row) => row !== current);
  const expandable = list.length > 0 || todos.length > 0 || (live && proofPoints.length > 0);
  // Rows that arrived since the last update form a batch that fades up with a
  // stagger. Rows already there on mount (history) are never animated.
  const [batch, setBatch] = useState({ count: list.length, start: list.length });
  if (list.length !== batch.count) {
    setBatch({ count: list.length, start: Math.min(batch.count, list.length) });
  }
  const toolSteps = steps.filter((step) => step.kind === "tool");
  // Failed checks the agent later fixed are reported as a fixed build, not as errors.
  const fixed = fixedBuildErrors(toolSteps);
  const errors =
    toolSteps.filter(failedStep).length - fixed;
  const endedAt = completedAt ?? toolSteps.at(-1)?.endedAt;
  const written = status === "completed" ? changedFiles(toolSteps) : [];
  // Deletes count here though they have no chip, so a delete-only run can be reviewed.
  const wrote = status === "completed" && runWrittenPaths(toolSteps).length > 0;
  const [reviewOpen, setReviewOpen] = useState(false);
  const reviewOpened = useOpenedOnce(reviewOpen);
  const [report, setReport] = useState<"tour" | "review" | null>(null);
  const result = useRunChanges(wrote ? checkpointId : null);
  const changes = result instanceof Error ? undefined : result;
  const delta = changes ? totalDelta(changes) : undefined;
  const filesChanged = changes?.length ?? changedCount(toolSteps);
  const settle =
    startedLive && "animate-in fade-in-0 duration-300 motion-reduce:animate-none";

  // A run that ended on a broken preview doesn't get the success state.
  const previewNote = previewErrorsNote(status, previewErrors?.count ?? 0);
  // Offline, the steps are as old as the connection: they say nothing about the run. Nor do they while others work.
  const hint = live && !reconnecting && !waitsFor ? runWaitHint({ startedAt, steps, now }) : undefined;

  const plural = (count: number, one: string) => count > 0 && `${count} ${one}${count === 1 ? "" : "s"}`;
  const stepCount = plural(toolSteps.length, "step") || "0 steps";
  const summary = [
    plural(filesChanged, "file"),
    plural(commandCount(toolSteps), "command"),
    fixed > 0 && "fixed the build",
  ].filter(Boolean).join(", ") || stepCount;
  const scope = status === "completed" ? lastCheckScope(toolSteps) : undefined;
  const broken = errors > 0 || failed || Boolean(previewNote);
  // A run that went well has nothing to say in a quiet chat but its reply.
  const hidden = quiet && status === "completed" && !broken;
  // How long the current step has gone on; between steps, since the last one ended.
  const since = current?.line?.step.startedAt ?? steps.findLast((step) => step.endedAt)?.endedAt ?? startedAt;

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        toggled.current = true;
        setOpen(next);
      }}
      data-run-status={live ? "running" : status}
      className="@container flex w-full flex-col"
    >
      {/* A live run reads downwards, so what it does now stands under its steps. */}
      {!hidden && <div className={cn("relative flex items-center gap-2", live && "order-1", live && open && expandable && "mt-5.5")}>
        {live ? (
          <MarkGlyph name={reconnecting ? "waiting" : liveGlyph(current?.line?.step.tool)} animate className="text-brand-text" />
        ) : (
          <MarkGlyph
            name={status === "cancelled" ? "stopped" : broken ? "failed" : "done"}
            animate={startedLive}
            className={status === "cancelled" ? "text-muted-foreground" : broken ? "text-destructive" : "text-success"}
          />
        )}
        <CollapsibleTrigger
          disabled={!expandable}
          className={cn(
            "group/run relative flex min-h-6.25 min-w-0 items-baseline gap-1.75 rounded-sm text-left text-sm/[25px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
            // A finger needs more than the line is high.
            "after:absolute after:inset-x-0 after:-inset-y-2.5 md:after:hidden",
            live && "flex-1 text-brand-text",
          )}
        >
          {live ? (
            <>
              {reconnecting ? (
                <span className="min-w-0 truncate">Reconnecting…</span>
              ) : (
                <LiveLabel
                  progress={liveTodoProgress(todos, current?.line?.step.tool)}
                  line={current?.line ?? null}
                  waitsFor={waitsFor}
                  reply={projectId && messageId ? { projectId, messageId } : null}
                />
              )}{" "}
              <span className="ml-auto shrink-0 text-[13px] font-normal text-muted-foreground tabular-nums">
                {formatDuration(now - since)}
              </span>
            </>
          ) : (
            <>
              <span className={cn("shrink-0", settle)}>
                {status === "cancelled"
                  ? `Stopped after ${stepCount}`
                  : failed
                  ? `Failed${endedAt ? ` after ${formatDuration(endedAt - startedAt)}` : ""}`
                  : previewNote
                  ? "Finished"
                  : endedAt
                    ? `Worked for ${formatDuration(endedAt - startedAt)}`
                    : "Worked"}
              </span>{" "}
              {status !== "cancelled" && (
                <span className={cn("min-w-0 truncate text-[13px] font-normal text-muted-foreground", settle)} title={summary}>
                  {summary}
                </span>
              )}
              {/* Outside the truncating summary, so the summary is cut first and
                  the only text signal that a step failed stays visible (#264). */}
              {errors > 0 && (
                <span className={cn("shrink-0 text-[13px] font-normal text-destructive", settle)}>
                  · {errors} {errors === 1 ? "error" : "errors"}
                </span>
              )}
              {previewNote && (
                <span className={cn("shrink-0 text-[13px] font-normal text-destructive", settle)}>· {previewNote}</span>
              )}
              {expandable && (
                <ChevronRightIcon className="size-3.5 shrink-0 self-center text-muted-foreground transition-transform duration-200 group-hover/run:text-foreground group-data-[state=open]/run:rotate-90 motion-reduce:transition-none" />
              )}
            </>
          )}
        </CollapsibleTrigger>
        {/* Beside the trigger: a button can't sit inside another button. */}
        {previewNote && previewErrors?.fix && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 shrink-0 rounded-sm px-2.5 text-xs max-md:h-9"
            aria-label="Fix preview errors"
            disabled={previewErrors.sending}
            onClick={previewErrors.fix}
          >
            Fix
          </Button>
        )}
      </div>}
      {/* A quiet run says so honestly instead of looking frozen (#478). The
          live region stays mounted while the run is live, so screen readers
          announce the hint, or a lost connection, when it appears. */}
      {live && (
        <p
          role="status"
          className={cn(
            hint
              // transition-none: it fades in at its place, and does not slide there from sr-only.
              ? "order-1 mt-1 text-[13px]/5 text-muted-foreground transition-none animate-in fade-in-0 duration-300 motion-reduce:animate-none"
              : "sr-only",
          )}
        >
          {reconnecting ? "Reconnecting…" : hint}
        </p>
      )}
      {!hidden && expandable && (
        // As wide as the margin, so the fold's clipping keeps the glyphs in it.
        <CollapsibleContent
          className={cn(
            "-ml-10 overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down motion-reduce:animate-none",
            MARGIN,
          )}
        >
          {!live && (
            <p className="mt-1 mb-2 text-[13px]/5 text-muted-foreground [overflow-wrap:anywhere]">
              {[stepCount, model].filter(Boolean).join(" · ")}
              {messageId && <> <RunCost messageId={messageId} /></>}
            </p>
          )}
          {live && proofPoints.length > 0
            ? <ProofPointList points={proofPoints} live />
            : todos.length > 0 && <RunTodoList todos={todos} live={live} />}
          <AgentRunLog list={list} added={added} live={live} newFrom={batch.start} onOpenFile={onOpenFile} />
        </CollapsibleContent>
      )}
      {(hidden || !open) && added.length > 0 && (
        <div className="mt-2.25 space-y-2">
          {/* A swarm's main agent answered meanwhile (ADR 0027): a question doesn't stay without its answer. */}
          {added.some(({ id }) => id === "helpers")
            ? <AgentRunLog list={list.filter(({ kind }) => kind === "words" || kind === "added")} added={added} live={live} />
            : added.map(({ id, node }) => <Fragment key={id}>{node}</Fragment>)}
        </div>
      )}
      {(wrote || outcome) && (
        <ChangedFiles
          paths={quiet ? [] : written}
          animate={startedLive}
          onOpenFile={onOpenFile}
          delta={delta}
          outcome={outcome}
          onReview={changes?.length ? () => setReviewOpen(true) : undefined}
          // What is saved outlives the files it was written from.
          onExplain={wrote && messageId ? () => setReport("tour") : undefined}
          onSecondOpinion={wrote && messageId && projectId ? () => setReport("review") : undefined}
          note={
            !wrote
              ? undefined
              : checkpointId === null
              ? "History no longer available"
              : result instanceof Error
                ? "Diff unavailable"
                : changes === null
                  ? "Too much to diff"
                  : undefined
          }
        />
      )}
      {/* The receipt stays in view when the run folds: it is what the run was asked to show. */}
      {!live && proofPoints.length > 0 && (
        <div className="mt-2.25">
          <ProofPointList
            points={proofPoints}
            live={false}
            tried={proofTried}
            pictureUrls={proofPictureUrls}
            fixIn={canFixPoints ? projectId : undefined}
          />
        </div>
      )}
      {scope && <CheckScope {...scope} />}
      {report === "tour" && messageId && (
        <RunTourDialog messageId={messageId} onClose={() => setReport(null)} onOpenFile={onOpenFile} />
      )}
      {report === "review" && messageId && projectId && (
        <RunReviewDialog messageId={messageId} projectId={projectId} onClose={() => setReport(null)} onOpenFile={onOpenFile} />
      )}
      {checkpointId && reviewOpened && (
        <RunDiffDialog
          projectId={projectId}
          checkpointId={checkpointId}
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          revertDisabled={revertDisabled}
        />
      )}
    </Collapsible>
  );
};
