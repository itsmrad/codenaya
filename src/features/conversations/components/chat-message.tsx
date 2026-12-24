"use client";

import { type ComponentProps, useEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import {
  BookOpenIcon,
  CheckIcon,
  BookmarkPlusIcon,
  CopyIcon,
  HammerIcon,
  KeyRoundIcon,
  PencilIcon,
  PlugIcon,
  RocketIcon,
  ListChecksIcon,
  RotateCcwIcon,
  Undo2Icon,
} from "lucide-react";

import {
  MessageAction,
  MessageActions,
  MessageResponse,
} from "@/components/ai-elements/message";
import { Suggestion } from "@/components/ai-elements/suggestion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { usePreviewErrors } from "@/features/sandbox-preview/hooks/use-preview-errors";
import { splitSlashSkills } from "@/features/skills/parse-slash";
import { cn } from "@/lib/utils";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { sanitizeAgentText, stuckFilePath } from "../agent-steps";
import { useChatSendBlock } from "../hooks/use-queue-chat-message";
import { useAgentTasks } from "../hooks/use-agent-tasks";
import { useLiveReply } from "../hooks/use-conversations";
import { buildPlanMessage, isPlanReply } from "../plan-mode";
import { userMessageBlocks } from "../user-message";
import { isFailedRunReply } from "../failed-run-reply";
import { RUN_VERDICT_LABELS, runVerdict } from "../run-verdict";
import { AgentRun, useRunStalled } from "./agent-run";
import { ForkCheckpointButton } from "./checkpoint-dialogs";
import { PlanEditor } from "./plan-editor";
import { ShipCard } from "./ship-card";
import { parseSuggestion, type SuggestionAction } from "../suggestions";
import { SwarmBoard } from "./swarm-board";
import { type StuckRetry, StuckRunCard } from "./stuck-run-card";
import { ElementChips } from "./element-chips";
import type { SelectedElement } from "../selected-elements";

interface UserMessageProps {
  content: string;
  /** Attached images, shown as thumbnails above the text. */
  imageUrls?: string[];
  /** Preview elements picked in Select mode (#227), shown as chips above the text. */
  elements?: SelectedElement[];
  /** Enabled skills: leading `/name` tokens naming one show as a chip. */
  skillNames?: ReadonlySet<string>;
  /** Sent while the conversation was open (not history): fades up on mount. */
  animate?: boolean;
  /** Opens "Remember for this project" with this text (#630); hidden when unset. */
  onRemember?: () => void;
  /** Proposes saving this message as a note; set only when it reads like a lasting preference. */
  onDismissProposal?: () => void;
}

export const UserMessage = ({
  content,
  imageUrls = [],
  elements = [],
  skillNames,
  animate = false,
  onRemember,
  onDismissProposal,
}: UserMessageProps) => {
  const textRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);
  // Read once: a message must not fade up again when `animate` turns true later.
  const [fadeUp] = useState(animate);
  const { skills, text } = useMemo(() => {
    const { names, rest } = splitSlashSkills(content);
    const skills = names.filter((name) => skillNames?.has(name));
    if (skills.length === 0) return { skills, text: content };
    // Tokens that name no enabled skill stay in the text as typed.
    const others = names.filter((name) => !skillNames?.has(name));
    return { skills, text: others.map((name) => `/${name} `).join("") + rest };
  }, [content, skillNames]);
  const blocks = useMemo(() => userMessageBlocks(text), [text]);

  useEffect(() => {
    const el = textRef.current;
    if (el) setClamped(el.scrollHeight > el.clientHeight + 1);
  }, [content]);

  return (
    // min-w-0 + overflow-wrap:anywhere: a long unbroken token (URL, path) must
    // wrap instead of widening the bubble past the panel.
    <div
      className={cn(
        "group/user ml-auto flex min-w-0 max-w-[90%] flex-col items-end @sm:max-w-[85%]",
        fadeUp && "animate-fade-up motion-reduce:animate-none",
      )}
    >
      <ElementChips elements={elements} className="mb-1.5 justify-end" />
      {imageUrls.length > 0 && (
        <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
          {imageUrls.map((url, index) => (
            <a key={url} href={url} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element -- Convex storage URL */}
              <img
                src={url}
                // A CORS request: the WebContainer engine's COEP (require-corp)
                // blocks plain cross-origin images, and Convex storage sends CORS.
                crossOrigin="anonymous"
                alt={`Attached image ${index + 1}`}
                className="size-20 rounded-lg border object-cover"
              />
            </a>
          ))}
        </div>
      )}
      {(content.trim() || skills.length > 0) && (
        <div
          ref={textRef}
          className={cn(
            "min-w-0 max-w-full space-y-2 overflow-hidden rounded-2xl rounded-br-md bg-muted px-3.5 py-2 text-sm/6 [overflow-wrap:anywhere]",
            // 8 lines of text/6.
            !expanded && "max-h-52",
          )}
        >
          {skills.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {skills.map((name) => (
                <Badge
                  key={name}
                  variant="outline"
                  title={`Skill: ${name}`}
                  className="bg-background/60 font-medium"
                >
                  <BookOpenIcon />/{name}
                </Badge>
              ))}
            </div>
          )}
          {blocks.map((block, index) =>
            block.kind === "code" ? (
              <pre
                key={index}
                className="-mx-1.5 overflow-x-auto rounded-md bg-background/60 px-2 py-1.5 font-mono text-xs/5 [overflow-wrap:normal]"
              >
                {block.text}
              </pre>
            ) : (
              <p key={index} className="whitespace-pre-wrap">
                {block.text}
              </p>
            ),
          )}
        </div>
      )}
      {clamped && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-1 mr-1 text-xs text-muted-foreground hover:text-foreground"
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
      {onRemember && onDismissProposal && (
        <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1 text-xs text-muted-foreground">
          <span>Remember this for the project?</span>
          <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={onRemember}>
            Remember
          </Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={onDismissProposal}>
            Not now
          </Button>
        </div>
      )}
      {onRemember && !onDismissProposal && (
        <MessageActions className="mt-0.5 opacity-0 transition-opacity duration-100 group-hover/user:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
          <MessageAction
            size="icon-sm"
            label="Remember for this project"
            tooltip="Remember for this project"
            onClick={onRemember}
            className="size-7 text-muted-foreground hover:text-foreground"
          >
            <BookmarkPlusIcon className="size-3.5" />
          </MessageAction>
        </MessageActions>
      )}
    </div>
  );
};

/**
 * Reveals text a few characters per frame, so a reply that arrives while the
 * user is watching types out instead of appearing all at once. Text already
 * complete on mount (history) shows in full.
 */
const useTypewriter = (text: string, animate: boolean) => {
  const [shown, setShown] = useState(animate ? 0 : text.length);
  useEffect(() => {
    if (shown >= text.length) return;
    // One character per frame when close, up to 8 when far behind, so a long
    // reply catches up in seconds rather than minutes.
    const frame = requestAnimationFrame(() =>
      setShown((s) => {
        const step = Math.min(8, Math.max(1, Math.ceil((text.length - s) / 40)));
        return Math.min(text.length, s + step);
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [shown, text.length]);
  // Animation turned off mid-reply (e.g. reduced motion): show it all.
  return animate ? text.slice(0, shown) : text;
};

/**
 * Plan replies are checklists (#263). Their checkboxes are display-only, so
 * screen readers skip them and read the step text instead.
 */
const replyComponents = {
  input: ({ node, ...props }: ComponentProps<"input"> & { node?: unknown }) => {
    void node;
    return <input {...props} aria-hidden="true" tabIndex={-1} />;
  },
};

interface AssistantMessageProps {
  message: Doc<"messages">;
  /** Last message in the conversation: gets the retry action. */
  isLast: boolean;
  pathOf?: (fileId: string) => string | undefined;
  onOpenFile?: (path: string) => void;
  onRetry?: () => void;
  /** Set when a checkpoint was taken before this run (#43). */
  onRestore?: () => void;
  /** The checkpoint taken before this run; null once pruned (#225). */
  checkpointId?: Id<"checkpoints"> | null;
  onStopAndUndo?: () => void;
  stoppingAndUndoing?: boolean;
  /** An agent run is in progress, so files can't be reverted. */
  revertDisabled?: boolean;
  /** A plan-mode reply (#120): sends the plan, as is or edited (#527), as the next build message. */
  onBuildPlan?: (message: string) => Promise<boolean>;
  /** A stuck run (#306), on a model with a tier above it: resends on that one. */
  stuckRetry?: StuckRetry;
  /** A stuck run (#306): pre-fills a plan-mode message about the loop. */
  onDiagnose?: () => void;
  /** A next-step chip (#256): runs its action, or fills the composer with the prompt, unsent. */
  onSuggestion?: (line: string) => void;
}

const ACTION_ICONS: Record<SuggestionAction["kind"], typeof PlugIcon> = {
  connect: PlugIcon,
  publish: RocketIcon,
  "env-vars": KeyRoundIcon,
};

export const AssistantMessage = ({
  message: saved,
  isLast,
  pathOf,
  onOpenFile,
  onRetry,
  onRestore,
  onBuildPlan,
  stuckRetry,
  onDiagnose,
  onSuggestion,
  checkpointId,
  onStopAndUndo,
  stoppingAndUndoing,
  revertDisabled,
}: AssistantMessageProps) => {
  const live = useLiveReply(saved);
  const message = live ?? saved;
  const [copied, setCopied] = useState(false);
  // The plan's Markdown while the user edits it; null when not editing.
  const [planDraft, setPlanDraft] = useState<string | null>(null);
  // Set from the first click until the build message lands, so a double
  // click can't start two builds. Cleared only if the message wasn't sent.
  const [buildingPlan, setBuildingPlan] = useState(false);
  // Cancel hands focus back to "Edit plan", which mounts again.
  const refocusEdit = useRef(false);
  const status = message.status ?? "completed";
  const steps = message.steps ?? [];
  const verdict = runVerdict(message);
  const content = sanitizeAgentText(message.content, pathOf);
  // Safety net for a run that died without reporting back (e.g. the worker
  // crashed): after a long silence, offer a retry instead of a bare spinner.
  // The server fails such a run for good after LOST_RUN_MS.
  const stalled = useRunStalled(live);
  const previewErrors = usePreviewErrors();
  const fixSending = useChatSendBlock(message.projectId) !== null;
  // Seen running: the reply settles in once it completes. A reply loaded
  // already completed (history) stays still.
  const [startedProcessing] = useState(status === "processing");
  const settle = startedProcessing && "animate-fade-up motion-reduce:animate-none";
  // Plan-mode runs also answer questions (#311); only a plan can be built.
  const isPlan = message.mode === "plan" && isPlanReply(content);
  const canBuildPlan = Boolean(isPlan && isLast && onBuildPlan);
  const editingPlan = canBuildPlan && planDraft !== null;
  const buildPlan = async (build: string) => {
    if (buildingPlan || !onBuildPlan) return;
    setBuildingPlan(true);
    // A send that fails or throws re-enables the buttons; a sent build keeps them off.
    try {
      if (!(await onBuildPlan(build))) setBuildingPlan(false);
    } catch (error) {
      setBuildingPlan(false);
      throw error;
    }
  };
  const tasks = useAgentTasks(message.mode === "swarm" ? message._id : null);
  const reduceMotion = useReducedMotion();
  const shown = useTypewriter(content, startedProcessing && !reduceMotion);

  const restoreAction = onRestore && status !== "processing" && (
    <MessageAction
      size="icon-sm"
      label="Restore to before this run"
      tooltip="Restore to before this run"
      onClick={onRestore}
      className="size-7 text-muted-foreground hover:text-foreground"
    >
      <Undo2Icon className="size-3.5" />
    </MessageAction>
  );

  const copy = () => {
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const run = (status === "processing" || steps.length > 0) && (
    <AgentRun
      steps={steps}
      status={status}
      startedAt={message._creationTime}
      completedAt={message.completedAt}
      model={message.runModel?.label}
      stalled={stalled}
      failed={Boolean(message.stuck) || isFailedRunReply(message.content)}
      onOpenFile={onOpenFile}
      previewErrors={isLast ? { ...previewErrors, sending: fixSending } : undefined}
      onStopAndUndo={onStopAndUndo}
      stoppingAndUndoing={stoppingAndUndoing}
      checkpointId={checkpointId}
      revertDisabled={revertDisabled}
      messageId={message._id}
    />
  );

  return (
    <div className="group/msg flex w-full flex-col gap-3">
      {message.mode === "swarm" ? (
        <SwarmBoard message={message} tasks={tasks} onOpenFile={onOpenFile}>
          {run || undefined}
        </SwarmBoard>
      ) : run}
      {stalled && isLast && onRetry && (
        <div className="flex items-center gap-2">
          <span className="inline-flex h-5.5 items-center rounded-full bg-destructive/10 px-2 text-[11.5px] text-destructive">
            Taking too long
          </span>
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            <RotateCcwIcon className="size-3.5" />
            {/* Says what it does: sending stops the run that is still processing (#493). */}
            Stop and retry
          </Button>
        </div>
      )}
      {status === "cancelled" && steps.length === 0 && (
        <p className="text-sm text-muted-foreground">Request cancelled</p>
      )}
      {/* A stopped run may still have changed files. */}
      {status === "cancelled" && (restoreAction || checkpointId) && (
        <MessageActions className="-ml-1.5 -mt-1">
          {restoreAction}
          {checkpointId && <ForkCheckpointButton checkpointId={checkpointId} />}
        </MessageActions>
      )}
      {verdict && (
        <Badge
          variant="outline"
          role="status"
          aria-label={`Run outcome: ${RUN_VERDICT_LABELS[verdict]}`}
          className="max-w-full whitespace-normal text-muted-foreground"
        >
          {RUN_VERDICT_LABELS[verdict]}
        </Badge>
      )}
      {status === "completed" && content && (
        <>
          {isPlan && (
            <Badge variant="outline" className={cn("-mb-1 text-muted-foreground", settle)}>
              <ListChecksIcon />
              Plan
            </Badge>
          )}
          {editingPlan ? (
            <PlanEditor
              value={planDraft}
              onChange={setPlanDraft}
              onBuild={buildPlan}
              onCancel={() => {
                refocusEdit.current = true;
                setPlanDraft(null);
              }}
              building={buildingPlan}
            />
          ) : (
            <MessageResponse
              className={cn("chat-prose", settle)}
              controls={{ code: { copy: true, download: false } }}
              components={replyComponents}
            >
              {shown}
            </MessageResponse>
          )}
          {verdict === "no-changes" && (
            <p className="text-xs text-muted-foreground">No files were changed in this run.</p>
          )}
          {message.stuck && (
            <StuckRunCard
              stuck={message.stuck}
              filePath={stuckFilePath(message.stuck, pathOf)}
              retry={isLast ? stuckRetry : undefined}
              onDiagnose={isLast ? onDiagnose : undefined}
              onRestore={onRestore}
              onOpenFile={onOpenFile}
            />
          )}
          {canBuildPlan && !editingPlan && (
            <div className={cn("flex flex-wrap gap-2", settle)}>
              <Button
                type="button"
                size="sm"
                disabled={buildingPlan}
                onClick={() => buildPlan(buildPlanMessage(message.content))}
              >
                <HammerIcon className="size-3.5" />
                Build this plan
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={buildingPlan}
                onClick={() => setPlanDraft(message.content)}
                ref={(button) => {
                  if (button && refocusEdit.current) {
                    refocusEdit.current = false;
                    button.focus();
                  }
                }}
              >
                <PencilIcon className="size-3.5" />
                Edit plan
              </Button>
            </div>
          )}
          {message.firstBuild && <ShipCard projectId={message.projectId} />}
          {/* Only under the latest build reply; a plan has "Build this plan". */}
          {isLast && onSuggestion && message.mode !== "plan" && !message.stuck && message.suggestions?.length ? (
            <div className={cn("flex flex-wrap gap-2", settle)}>
              {message.suggestions.map((line) => {
                const { label, action } = parseSuggestion(line);
                // The ship card already offers Publish under a first build.
                if (message.firstBuild && action?.kind === "publish") return null;
                const Icon = action && ACTION_ICONS[action.kind];
                return (
                  <Suggestion
                    key={line}
                    suggestion={line}
                    onClick={onSuggestion}
                    className="h-auto whitespace-normal px-3 py-1.5 text-left text-xs font-normal"
                  >
                    {Icon && <Icon className="size-3.5" aria-hidden />}
                    {label}
                  </Suggestion>
                );
              })}
            </div>
          ) : null}
          <MessageActions
            className={cn(
              "-ml-1.5 -mt-1 opacity-0 transition-opacity duration-100 group-hover/msg:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100",
              startedProcessing && "animate-in fade-in-0 duration-300 motion-reduce:animate-none",
            )}
          >
            <MessageAction
              size="icon-sm"
              label={copied ? "Copied" : "Copy"}
              tooltip={copied ? "Copied" : "Copy"}
              onClick={copy}
              className="size-7 text-muted-foreground hover:text-foreground"
            >
              {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
            </MessageAction>
            {isLast && onRetry && (
              <MessageAction
                size="icon-sm"
                label="Retry"
                tooltip="Retry"
                onClick={onRetry}
                className="size-7 text-muted-foreground hover:text-foreground"
              >
                <RotateCcwIcon className="size-3.5" />
              </MessageAction>
            )}
            {/* The stuck card offers it already. */}
            {!message.stuck && restoreAction}
            {checkpointId && <ForkCheckpointButton checkpointId={checkpointId} />}
          </MessageActions>
        </>
      )}
    </div>
  );
};
