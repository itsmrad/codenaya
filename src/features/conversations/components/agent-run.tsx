"use client";

import { formatDuration } from "@/lib/format-duration";
import { useNow } from "@/hooks/use-now";

import { type CSSProperties, createElement, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import {
  BookOpenIcon,
  SearchIcon,
  BrainIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleXIcon,
  FilePenIcon,
  FilePlus2Icon,
  FileSymlinkIcon,
  FileTextIcon,
  FileDiffIcon,
  FileX2Icon,
  FolderPlusIcon,
  FolderTreeIcon,
  GlobeIcon,
  HammerIcon,
  KeyRoundIcon,
  ListChecksIcon,
  PlugIcon,
  WrenchIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";

import { MessageResponse } from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import {
  type AgentStep,
  BUILD_VERIFIED,
  STALLED_RUN_MS,
  closeOpenSteps,
  fixedBuildErrors,
  lastRunActivity,
  previewErrorsNote,
  runWaitHint,
  runWrittenPaths,
} from "../agent-steps";
import { useRunChanges } from "../hooks/use-checkpoints";
import { useActiveRun, useLiveReply, useLiveText } from "../hooks/use-conversations";
import { type RunRow, type StepLine, basename, changedCount, changedFiles, currentLabel, failedStep, lineLabel, rows } from "../run-rows";
import { LineDelta, RunDiffDialog, totalDelta } from "./run-diff-dialog";
import { RunCost } from "./run-cost";
import { LoaderGrid } from "./run-loader";

export { liveStepLabel } from "../run-rows";

const TOOL_ICONS: Record<string, LucideIcon> = {
  searchFiles: SearchIcon,
  readFiles: FileTextIcon,
  listFiles: FolderTreeIcon,
  writeFiles: FilePlus2Icon,
  createFiles: FilePlus2Icon,
  createFolder: FolderPlusIcon,
  scaffoldViteApp: FolderPlusIcon,
  updateFile: FilePenIcon,
  editFile: FilePenIcon,
  renameFile: FileSymlinkIcon,
  deleteFiles: FileX2Icon,
  scrapeUrls: GlobeIcon,
  setEnvVar: KeyRoundIcon,
  setEnvVarFromRef: KeyRoundIcon,
  loadSkill: BookOpenIcon,
  delegateTasks: UsersIcon,
  handOff: UsersIcon,
  checkBuild: HammerIcon,
};

const toolIcon = (tool = "") => TOOL_ICONS[tool] ?? (tool.includes("__") ? PlugIcon : WrenchIcon);

/** Shared by every file chip so run logs, swarm rows and changed files read alike. */
const CHIP = "inline-flex min-w-0 items-center rounded-[6px] bg-muted/60 text-[11.5px] text-foreground/90 shadow-[inset_0_0_0_1px_var(--border)]";

interface FileChipProps {
  path: string;
  onOpen?: (path: string) => void;
  /** A skill, URL or env var name rather than a project file. */
  label?: boolean;
  /** Show the whole path, for swarm rows. */
  full?: boolean;
}

export const FileChip = ({ path, onOpen, label = false, full = false }: FileChipProps) => {
  const className = cn(
    CHIP,
    "h-5.5 px-1.5",
    full ? "max-w-full" : "max-w-[55%] @sm:max-w-[60%]",
    label ? "font-sans" : "font-mono",
  );
  const name = <span className="truncate">{label || full ? path : basename(path)}</span>;
  return onOpen ? (
    <button
      type="button"
      title={path}
      onClick={() => onOpen(path)}
      className={cn(className, "transition-colors duration-150 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 motion-reduce:transition-none")}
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
const NON_FILE_TOOLS = new Set(["searchFiles", "scrapeUrls", "setEnvVar", "setEnvVarFromRef", "loadSkill", "checkBuild", "delegateTasks"]);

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
          className="h-5.5 rounded-[6px] px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          +{more} more
        </button>
      )}
    </>
  );
};

/** Icon on the timeline rule: opaque so the rule stops at it, hover included. */
const RULE_ICON =
  "relative z-10 size-3.5 shrink-0 bg-card text-muted-foreground transition-colors duration-150 group-hover/step:bg-[color-mix(in_srgb,var(--accent)_40%,var(--card))] motion-reduce:transition-none";

const ThinkingRow = ({ step, onOpenChange }: { step: AgentStep; onOpenChange?: (open: boolean) => void }) => {
  const [expanded, setExpanded] = useState(false);
  const text = step.text ?? "";
  return (
    <Collapsible onOpenChange={onOpenChange}>
      <CollapsibleTrigger className="group/step flex min-h-7 w-full items-center gap-2 rounded-md px-1.5 text-left text-[13px] text-foreground/80 outline-none transition-colors duration-150 hover:bg-accent/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 motion-reduce:transition-none">
        <BrainIcon className={RULE_ICON} />
        <span>
          {step.endedAt ? `Thought for ${formatDuration(step.endedAt - step.startedAt)}` : "Thought"}
        </span>
        <ChevronRightIcon className="size-3.5 text-muted-foreground transition-transform duration-200 group-data-[state=open]/step:rotate-90 motion-reduce:transition-none" />
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down motion-reduce:animate-none">
        <div className="mb-1 ml-7 border-l border-border pl-3">
          <p
            className={cn(
              "whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-muted-foreground",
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
  const verified = row.step.tool === "checkBuild" && row.step.text === BUILD_VERIFIED;
  return (
    <div>
      {/* Icon column + label column: chips wrap under the label, clear of
          the icon column and the timeline rule drawn through it. */}
      <div
        className={cn(
          "group/step flex min-h-7 min-w-0 items-start gap-2 rounded-md px-1.5 py-1 text-[13px] text-foreground/80 transition-colors duration-150 hover:bg-accent/40 motion-reduce:transition-none",
          failed && "text-destructive",
        )}
      >
        {createElement(toolIcon(row.step.tool), {
          className: cn(RULE_ICON, "mt-[3px]", failed && "text-destructive"),
        })}
        <div className="flex min-h-5 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="shrink-0">{lineLabel(row, live)}</span>
          <Targets row={row} onOpenFile={onOpenFile} />
        </div>
        {live && (
          <span
            aria-hidden
            className="mt-1 size-3 shrink-0 animate-spin rounded-full border-[1.5px] border-border border-t-foreground/70 motion-reduce:animate-none"
          />
        )}
        {failed && <CircleXIcon className="mt-[3px] size-3.5 shrink-0 text-destructive" />}
        {verified && <CheckCircle2Icon className="mt-[3px] size-3.5 shrink-0 text-muted-foreground" />}
      </div>
      {failed && row.step.error && (
        // A button so touch and keyboard users can expand the full error;
        // `title` stays for mouse users.
        <button
          type="button"
          aria-expanded={errorExpanded}
          onClick={() => setErrorExpanded((expanded) => !expanded)}
          title={row.step.error}
          className={cn(
            "block w-full rounded-sm pb-1 pl-7 text-left text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
            errorExpanded ? "whitespace-pre-wrap break-words" : "truncate",
          )}
        >
          {row.step.error}
        </button>
      )}
    </div>
  );
};

/** The line the rows' icons sit on. */
const TIMELINE = "relative before:absolute before:inset-y-1 before:left-[12.5px] before:w-px before:bg-border";

/**
 * A stretch of work: one summary line that unfolds to its steps. Failed steps
 * stay in view when it is folded. Folded while the run goes; in an ended run,
 * which is folded as a whole, one click shows every step.
 */
const WorkRow = ({
  lines,
  summary,
  live,
  onOpenFile,
}: {
  lines: StepLine[];
  summary: string;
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
          className="group/step flex min-h-7 w-full items-center gap-2 rounded-md px-1.5 text-left text-[13px] text-foreground/80 outline-none transition-colors duration-150 hover:bg-accent/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 motion-reduce:transition-none"
        >
          <ListChecksIcon className={RULE_ICON} />
          <span className="min-w-0">{summary}</span>
          <ChevronRightIcon
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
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
  live,
  entryIndex,
  onOpenFile,
}: {
  row: RunRow;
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
    <div className={cn(entry && "animate-fade-up motion-reduce:animate-none")} style={entry}>
      {row.kind === "words" ? (
        <div className="py-1.5 pl-7 pr-1.5">
          <MessageResponse className="chat-prose">{row.text}</MessageResponse>
        </div>
      ) : row.kind === "work" ? (
        <WorkRow lines={row.lines} summary={row.summary} live={live} onOpenFile={onOpenFile} />
      ) : row.line ? (
        <StepRow row={row.line} live onOpenFile={onOpenFile} />
      ) : null}
    </div>
  );
};

/** Shared timeline for expanded swarm rows, without another run header. */
export const AgentRunLog = ({
  steps,
  live,
  failed,
  onOpenFile,
}: {
  steps: AgentStep[];
  live: boolean;
  /** The task failed, so a step it left open failed too. */
  failed?: boolean;
  onOpenFile?: (path: string) => void;
}) => (
  <div className={TIMELINE}>
    {rows({ steps, failed }, live).map((row) => (
      <RunRowView key={row.key} row={row} live={live} onOpenFile={onOpenFile} />
    ))}
  </div>
);

interface RunProgress {
  status?: "processing" | "completed" | "cancelled";
  _creationTime: number;
  steps?: AgentStep[];
}

/**
 * True once a processing run has gone `STALLED_RUN_MS` without progress: it
 * most likely died without reporting back. Wakes once at the deadline rather
 * than ticking, and resets when a new step arrives.
 */
export const useRunStalled = (run: RunProgress | undefined) => {
  const deadline =
    run?.status === "processing"
      ? lastRunActivity(run._creationTime, run.steps ?? []) + STALLED_RUN_MS
      : undefined;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === undefined) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline]);
  return deadline !== undefined && now >= deadline;
};

/**
 * Reports the id of a run that has stalled, or undefined, and renders nothing.
 * Apart from the chat panel, so a step doesn't re-render every message. Mounted
 * between runs too: a new reply then has its live steps at once.
 */
export const RunStallWatch = ({
  projectId,
  run,
  onChange,
}: {
  projectId: Id<"projects">;
  run: Doc<"messages"> | undefined;
  onChange: (stalledId: Id<"messages"> | undefined) => void;
}) => {
  useActiveRun(projectId);
  const stalledId = useRunStalled(useLiveReply(run)) ? run?._id : undefined;
  useEffect(() => onChange(stalledId), [stalledId, onChange]);
  return null;
};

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
  note,
}: {
  paths: string[];
  animate: boolean;
  onOpenFile?: (path: string) => void;
  /** The run's line counts, once its diff is known (#225). */
  delta?: { additions: number; deletions: number };
  /** Opens the run's diff. */
  onReview?: () => void;
  /** Why the run has no diff to review. */
  note?: string;
}) => {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? paths : paths.slice(0, CHANGED_LIMIT);
  const more = paths.length - visible.length;
  return (
    <div
      data-slot="changed-files"
      className="flex flex-wrap gap-1.5 border-t border-border px-3 py-2"
    >
      {visible.map((path, index) => (
        <button
          key={path}
          type="button"
          title={path}
          disabled={!onOpenFile}
          onClick={() => onOpenFile?.(path)}
          className={cn(
            CHIP,
            "h-7 max-w-full px-2 font-mono transition-colors duration-150 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:hover:bg-muted/60 motion-reduce:transition-none",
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
          className="h-7 rounded-md px-1.5 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          +{more} more
        </button>
      )}
      {onReview && (
        <button
          type="button"
          onClick={onReview}
          className="ml-auto inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[11.5px] text-muted-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 motion-reduce:transition-none"
        >
          <FileDiffIcon className="size-3.5" />
          Review changes
          {delta && <LineDelta change={{ binary: false, tooLarge: false, ...delta }} />}
        </button>
      )}
      {note && (
        <span className="ml-auto inline-flex h-7 items-center text-[11.5px] text-muted-foreground">
          {note}
        </span>
      )}
    </div>
  );
};

interface AgentRunProps {
  steps: AgentStep[];
  status: "processing" | "completed" | "cancelled";
  startedAt: number;
  completedAt?: number;
  /** "Provider · model" the run used, when recorded. */
  model?: string;
  /** Processing, but silent for too long (see `useRunStalled`). */
  stalled?: boolean;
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
  onStopAndUndo?: () => void;
  stoppingAndUndoing?: boolean;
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
}: {
  line: StepLine | null;
  reply: { projectId: Id<"projects">; messageId: Id<"messages"> } | null;
}) => {
  const writing = Boolean(useLiveText(line ? null : reply)?.text);
  const reduceMotion = useReducedMotion();
  const label = !line && writing ? "Writing the reply…" : currentLabel(line);
  return reduceMotion ? (
    <span className="min-w-0 truncate text-muted-foreground">{label}</span>
  ) : (
    <Shimmer as="span" duration={1.4} className="min-w-0 truncate">
      {label}
    </Shimmer>
  );
};

/**
 * One assistant turn's agent activity: a single collapsible block, live while
 * the run is going and collapsed to a one-line summary once it finishes.
 */
export const AgentRun = ({
  steps: recordedSteps,
  status,
  startedAt,
  completedAt,
  model,
  stalled = false,
  failed = false,
  onOpenFile,
  previewErrors,
  checkpointId,
  onStopAndUndo,
  stoppingAndUndoing,
  revertDisabled = false,
  messageId,
  projectId,
}: AgentRunProps) => {
  const live = status === "processing" && !stalled;
  // Replies stored before endings closed their steps can still have open ones.
  const steps = live ? recordedSteps : closeOpenSteps(recordedSteps, failed);
  const [open, setOpen] = useState(live);
  const toggled = useRef(false);
  const now = useNow(live);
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

  const all = rows({ steps }, live);
  // The header shows the current step.
  const current = all.find((row) => row.kind === "current");
  const list = all.filter((row) => row !== current);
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
  const result = useRunChanges(wrote ? checkpointId : null);
  const changes = result instanceof Error ? undefined : result;
  const delta = changes ? totalDelta(changes) : undefined;
  const filesChanged = changes?.length ?? changedCount(toolSteps);
  const settle =
    startedLive && "animate-in fade-in-0 duration-300 motion-reduce:animate-none";

  // A run that ended on a broken preview doesn't get the success state.
  const previewNote = previewErrorsNote(status, stalled, previewErrors?.count ?? 0);
  const hint = live ? runWaitHint({ startedAt, steps, now }) : undefined;

  const summary = [
    `${toolSteps.length} ${toolSteps.length === 1 ? "step" : "steps"}`,
    filesChanged > 0 &&
      `${filesChanged} ${filesChanged === 1 ? "file" : "files"} changed` +
        (delta ? ` +${delta.additions} −${delta.deletions}` : ""),
    fixed > 0 && "Fixed the build",
    model,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        toggled.current = true;
        setOpen(next);
      }}
      data-run-status={live ? "running" : stalled ? "stalled" : status}
      className="@container w-full overflow-hidden rounded-xl border border-border bg-card/60"
    >
      <div className="flex items-center">
        <CollapsibleTrigger
          disabled={list.length === 0}
          className="group/run flex h-9 min-w-0 flex-1 items-center gap-2 px-3 text-left text-[13px] outline-none transition-colors duration-100 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 disabled:cursor-default disabled:hover:bg-transparent"
        >
          {live ? (
            <>
              <LoaderGrid />
              <LiveLabel
                line={current?.line ?? null}
                reply={projectId && messageId ? { projectId, messageId } : null}
              />
              <span className="ml-auto flex min-w-0 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                {model && (
                  <span className="hidden max-w-48 truncate @sm:inline" title={model}>
                    {model} ·
                  </span>
                )}
                <span className="font-mono tabular-nums">{formatDuration(now - startedAt)}</span>
              </span>
            </>
          ) : (
            <>
              {errors > 0 || stalled || failed || status === "cancelled" || previewNote ? (
                <CircleAlertIcon
                  className={cn(
                    "size-3.5 shrink-0",
                    errors > 0 || stalled || failed || previewNote ? "text-destructive" : "text-muted-foreground",
                    settle,
                  )}
                />
              ) : (
                <CheckCircle2Icon className={cn("size-3.5 shrink-0 text-muted-foreground", settle)} />
              )}
              <span className={cn("shrink-0 text-foreground/80", settle)}>
                {stalled
                  ? "Stopped responding"
                  : status === "cancelled"
                  ? `Stopped after ${toolSteps.length} ${toolSteps.length === 1 ? "step" : "steps"}`
                  : failed
                  ? `Failed${endedAt ? ` after ${formatDuration(endedAt - startedAt)}` : ""}`
                  : previewNote
                  ? "Finished"
                  : endedAt
                    ? `Worked for ${formatDuration(endedAt - startedAt)}`
                    : "Worked"}
              </span>
              {status !== "cancelled" && (
                <span className={cn("min-w-0 truncate text-muted-foreground", settle)} title={summary}>
                  · {summary}
                </span>
              )}
              {messageId && status !== "processing" && <RunCost messageId={messageId} />}
              {/* Outside the truncating summary, so the summary is cut first and
                  the only text signal that a step failed stays visible (#264). */}
              {errors > 0 && (
                <span className={cn("shrink-0 text-destructive", settle)}>
                  · {errors} {errors === 1 ? "error" : "errors"}
                </span>
              )}
              {previewNote && (
                <span className={cn("shrink-0 text-destructive", settle)}>· {previewNote}</span>
              )}
              <ChevronRightIcon className="ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]/run:rotate-90 motion-reduce:transition-none" />
            </>
          )}
        </CollapsibleTrigger>
        {status === "processing" && checkpointId && onStopAndUndo && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="mr-1.5 h-7 shrink-0 px-2 text-xs"
            disabled={stoppingAndUndoing}
            onClick={onStopAndUndo}
          >
            {stoppingAndUndoing ? "Restoring…" : "Stop & undo"}
          </Button>
        )}
        {/* Beside the trigger: a button can't sit inside another button. */}
        {previewNote && previewErrors?.fix && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="mr-1.5 h-6 shrink-0 px-2 text-xs"
            aria-label="Fix preview errors"
            disabled={previewErrors.sending}
            onClick={previewErrors.fix}
          >
            Fix
          </Button>
        )}
      </div>
      {/* A quiet run says so honestly instead of looking frozen (#478). The
          live region stays mounted while the run is live, so screen readers
          announce the hint when it appears. */}
      {live && (
        <p
          role="status"
          className={cn(
            hint
              ? "border-t border-border px-3 py-2 text-xs text-muted-foreground animate-in fade-in-0 duration-300 motion-reduce:animate-none"
              : "sr-only",
          )}
        >
          {hint}
        </p>
      )}
      {list.length > 0 && (
        <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down motion-reduce:animate-none">
          <div className="border-t border-border px-1.5 py-1.5">
            <div className={TIMELINE}>
              {list.map((row, index) => (
                <RunRowView
                  key={row.key}
                  row={row}
                  live={live}
                  entryIndex={index >= batch.start ? index - batch.start : undefined}
                  onOpenFile={onOpenFile}
                />
              ))}
            </div>
          </div>
        </CollapsibleContent>
      )}
      {wrote && (
        <ChangedFiles
          paths={written}
          animate={startedLive}
          onOpenFile={onOpenFile}
          delta={delta}
          onReview={changes?.length ? () => setReviewOpen(true) : undefined}
          note={
            checkpointId === null
              ? "History no longer available"
              : result instanceof Error
                ? "Diff unavailable"
                : changes === null
                  ? "Too many files to diff"
                  : undefined
          }
        />
      )}
      {checkpointId && (
        <RunDiffDialog
          checkpointId={checkpointId}
          open={reviewOpen}
          onOpenChange={setReviewOpen}
          revertDisabled={revertDisabled}
        />
      )}
    </Collapsible>
  );
};
