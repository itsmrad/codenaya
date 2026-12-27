"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRightIcon,
  BookOpenIcon,
  CheckIcon,
  BookmarkPlusIcon,
  ChevronRightIcon,
  CopyIcon,
  FileTextIcon,
  HammerIcon,
  PencilIcon,
  Repeat2Icon,
  ListChecksIcon,
  RotateCcwIcon,
  Undo2Icon,
} from "lucide-react";

import {
  MessageAction,
  MessageActions,
} from "@/components/ai-elements/message";
import { Suggestion } from "@/components/ai-elements/suggestion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { usePreviewErrors } from "@/features/sandbox-preview/hooks/use-preview-errors";
import { splitSlashSkills } from "@/features/skills/parse-slash";
import { cn } from "@/lib/utils";

import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { sanitizeAgentText, stuckFilePath } from "../agent-steps";
import { PinCheck, type PinPictures } from "@/features/pinned-pages/components/pin-check";

import { useChatSendBlock } from "../hooks/use-queue-chat-message";
import { useAgentTasks } from "../hooks/use-agent-tasks";
import { useLiveReply } from "../hooks/use-conversations";
import { buildPlanMessage, isPlanReply } from "../plan-mode";
import { currentProof, proofOutcome } from "../proof-points";
import { userMessageBlocks } from "../user-message";
import { isFailedRunReply } from "../failed-run-reply";
import { splitKeptText } from "../run-rows";
import { RUN_VERDICT_LABELS, runVerdict } from "../run-verdict";
import { type AddedMessage, AgentRun, MARGIN } from "./agent-run";
import { ForkCheckpointButton } from "./fork-checkpoint-button";
import { PlanEditor } from "./plan-editor";
import { ReplyText } from "./reply-text";
import { ShipCard } from "./ship-card";
import { parseSuggestion } from "../suggestions";
import { helperStatus, swarmSoloReason } from "../swarm-status";
import { helpersInRun } from "./helper-list";
import type { RunCredits } from "../hooks/use-resend";
import { RunEndingCard, endingCard } from "./run-ending-card";
import { type StuckRetry, StuckRunCard } from "./stuck-run-card";
import { ElementChips } from "./element-chips";
import type { SelectedElement } from "../selected-elements";

const MESSAGE_ACTION = "h-7 w-7.5 rounded-sm text-muted-foreground hover:text-foreground max-md:size-10";

/**
 * A message's actions wait for a pointer in the gap under it, so they take no room.
 * Without a pointer they are always there, and use some of that gap.
 */
const GAP_ACTIONS =
  "gap-0 transition-opacity duration-100 motion-reduce:transition-none [@media(hover:none)]:-mb-4 [@media(hover:hover)]:absolute [@media(hover:hover)]:top-full [@media(hover:hover)]:mt-0 [@media(hover:hover)]:*:h-5.5 [@media(hover:hover)]:group-[:not(:hover)]/msg:not-focus-within:opacity-0";

/** Pictures on a message; each opens in full in a new tab. */
const MessagePictures = ({ urls, label, className, imageClassName }: { urls: string[]; label: string; className?: string; imageClassName?: string }) => (
  <div className={cn("flex flex-wrap gap-1.5", className)}>
    {urls.map((url, index) => (
      <a key={url} href={url} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element -- Convex storage URL */}
        <img
          src={url}
          // A CORS request: the WebContainer engine's COEP (require-corp)
          // blocks plain cross-origin images, and Convex storage sends CORS.
          crossOrigin="anonymous"
          alt={`${label} ${index + 1}`}
          className={cn("size-20 rounded-lg border object-cover", imageClassName)}
        />
      </a>
    ))}
  </div>
);

interface UserMessageProps {
  /** Unset for one still being sent, or sent into a run: the chat doesn't stop at those. */
  messageId?: Id<"messages">;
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
  /** Opens this request to change it and run it again. */
  onEdit?: () => void;
  /** Proposes saving this message as a note; set only when it reads like a lasting preference. */
  onDismissProposal?: () => void;
}

export const UserMessage = ({
  messageId,
  content,
  imageUrls = [],
  elements = [],
  skillNames,
  animate = false,
  onRemember,
  onEdit,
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
  const { files, blocks } = useMemo(() => {
    const all = userMessageBlocks(text);
    return { files: all.filter((block) => block.kind === "file"), blocks: all.filter((block) => block.kind !== "file") };
  }, [text]);

  useEffect(() => {
    const el = textRef.current;
    if (el) setClamped(el.scrollHeight > el.clientHeight + 1);
  }, [content]);

  return (
    // min-w-0 + overflow-wrap:anywhere: a long unbroken token (URL, path) must
    // wrap instead of widening the bubble past the panel.
    <div
      data-message-id={messageId}
      className={cn(
        "group/msg relative ml-auto flex min-w-0 max-w-[85%] flex-col items-end",
        fadeUp && "animate-fade-up motion-reduce:animate-none",
      )}
    >
      <ElementChips elements={elements} className="mb-1.5 justify-end" />
      {imageUrls.length > 0 && (
        <MessagePictures urls={imageUrls} label="Attached image" className="mb-1.5 justify-end" />
      )}
      {files.map((file, index) => (
        <details key={index} data-message-text className="group/file mb-1.5 max-w-full min-w-0 rounded-md border bg-muted/50 text-xs open:w-full">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md px-2 py-1.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-10 [&::-webkit-details-marker]:hidden">
            <FileTextIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate" title={file.name}>{file.name}</span>
            <ChevronRightIcon className="size-3.5 shrink-0 transition-transform group-open/file:rotate-90 motion-reduce:transition-none" aria-hidden />
          </summary>
          <pre
            tabIndex={0}
            role="region"
            aria-label={file.name}
            className="max-h-80 overflow-auto border-t px-2 py-1.5 font-mono text-xs/5 whitespace-pre-wrap [overflow-wrap:anywhere] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {file.text}
          </pre>
        </details>
      ))}
      {((files.length ? blocks.length > 0 : content.trim()) || skills.length > 0) && (
        <div
          ref={textRef}
          data-message-text
          className={cn(
            "min-w-0 max-w-full space-y-2 overflow-hidden rounded-2xl rounded-br-[6px] bg-accent px-3.5 py-2.25 text-sm/[22px] [overflow-wrap:anywhere]",
            // 8 lines and the padding.
            !expanded && "max-h-[194px]",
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
            ) : block.kind === "quote" ? (
              <blockquote key={index} className="border-l-2 border-muted-foreground/40 pl-2.5 whitespace-pre-wrap text-muted-foreground">
                {block.text}
              </blockquote>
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
          aria-expanded={expanded}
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
      {(onEdit || (onRemember && !onDismissProposal)) && (
        <MessageActions className={GAP_ACTIONS}>
          {onEdit && (
            <MessageAction label="Edit and run again" tooltip="Edit and run again" onClick={onEdit} className={MESSAGE_ACTION}>
              <PencilIcon className="size-4" />
            </MessageAction>
          )}
          {onRemember && !onDismissProposal && (
            <MessageAction
              label="Remember for this project"
              tooltip="Remember for this project"
              onClick={onRemember}
              className={MESSAGE_ACTION}
            >
              <BookmarkPlusIcon className="size-4" />
            </MessageAction>
          )}
        </MessageActions>
      )}
    </div>
  );
};

interface AssistantMessageProps {
  /** `imageUrls`: the pictures the agent took of the app it tried. */
  message: Doc<"messages"> & { imageUrls?: string[]; proofPictureUrls?: (string | null)[]; pinPictures?: PinPictures[] };
  /** What the user added while this reply's run was going. */
  added?: AddedMessage[];
  /** Last message in the conversation: gets the retry action. */
  isLast: boolean;
  pathOf?: (fileId: string) => string | undefined;
  onOpenFile?: (path: string) => void;
  /** Unset in a chat that can't be written in. False when it was not sent. */
  onRetry?: () => Promise<boolean>;
  /** Goes on where a run that ended early stopped. False when it was not sent. */
  onContinue?: () => Promise<boolean>;
  continueDisabled?: boolean;
  /** Whether a run that ended without credits can go on now. */
  credits?: RunCredits;
  /** The agent's memory was cleared after this reply. */
  forgotten?: boolean;
  /** Opens the last request to run it again in place, on another model. */
  onRerun?: () => void;
  /** Opens the model picker, for a run whose model was refused. */
  onPickModel?: () => void;
  /** Set when a checkpoint was taken before this run (#43). */
  onRestore?: () => void;
  /** The checkpoint taken before this run; null once pruned (#225). */
  checkpointId?: Id<"checkpoints"> | null;
  /** That checkpoint's number in Version history; older ones have none. */
  version?: number;
  onOpenHistory?: () => void;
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

export const AssistantMessage = ({
  message: saved,
  added,
  isLast,
  pathOf,
  onOpenFile,
  onRetry,
  onContinue,
  continueDisabled,
  credits,
  forgotten,
  onRerun,
  onPickModel,
  onRestore,
  onBuildPlan,
  stuckRetry,
  onDiagnose,
  onSuggestion,
  checkpointId,
  version,
  onOpenHistory,
  revertDisabled,
}: AssistantMessageProps) => {
  const message = useLiveReply(saved) ?? saved;
  const [copied, setCopied] = useState(false);
  // The plan's Markdown while the user edits it; null when not editing.
  const [planDraft, setPlanDraft] = useState<string | null>(null);
  // Set from the first click until the build message lands, so a double
  // click can't start two builds. Cleared only if the message wasn't sent.
  const [buildingPlan, setBuildingPlan] = useState(false);
  // Cancel hands focus back to "Edit plan", which mounts again.
  const refocusEdit = useRef(false);
  const status = message.status ?? "completed";
  const { steps, keptText } = splitKeptText(message.steps ?? []);
  const verdict = runVerdict(message);
  const proofPoints = message.proofPoints && currentProof(message.proofPoints, message.proofCheckedAt, message.steps);
  // The points say more than a build that passed. What went wrong otherwise is said first.
  const outcomeText = verdict && (((verdict === "verified" || verdict === "unverified") && proofPoints && proofOutcome(proofPoints)) || RUN_VERDICT_LABELS[verdict]);
  const content = sanitizeAgentText(message.content, pathOf);
  // It takes what it says out of the reply's text.
  const ending = isLast && onRetry ? endingCard(message, content, credits, forgotten) : null;
  const replyText = ending?.rest ?? content;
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
  const helpers = helpersInRun(message, tasks, steps);
  const between = helpers ? [...(added ?? []), ...helpers].sort((a, b) => a.at - b.at) : added;
  const solo = tasks?.length === 0 && status !== "cancelled" && swarmSoloReason(message.steps ?? [], status === "processing");

  const restoreAction = onRestore && status !== "processing" && (
    <MessageAction
      label="Restore to before this run"
      tooltip="Restore to before this run"
      onClick={onRestore}
      className={MESSAGE_ACTION}
    >
      <Undo2Icon className="size-4" />
    </MessageAction>
  );
  const forkAction = checkpointId && <ForkCheckpointButton checkpointId={checkpointId} iconClassName={MESSAGE_ACTION} />;

  const versionAction = version !== undefined && onOpenHistory && (
    <MessageAction
      label={`Version ${version}, from before this run. Open version history`}
      tooltip="The files from before this run"
      onClick={onOpenHistory}
      className={cn(MESSAGE_ACTION, "w-auto px-1.5 text-xs tabular-nums max-md:w-auto max-md:min-w-10")}
    >
      v{version}
    </MessageAction>
  );

  const rerunAction = isLast && onRerun && (
    <MessageAction
      label="Try again with another model"
      tooltip="Try again with another model"
      onClick={onRerun}
      className={MESSAGE_ACTION}
    >
      <Repeat2Icon className="size-4" />
    </MessageAction>
  );

  const outcome = outcomeText && (
    <span role="status" aria-label={`Run outcome: ${outcomeText}`} className="text-[13px]/[19px] text-muted-foreground">
      {outcomeText}
    </span>
  );

  const copy = () => {
    navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const endedCard = ending && onRetry && (
    <RunEndingCard
      projectId={message.projectId}
      text={ending.text}
      done={ending.done}
      action={ending.action}
      onRetry={onRetry}
      onContinue={onContinue}
      continueDisabled={continueDisabled}
      onPickModel={onPickModel}
    />
  );

  const run = (status === "processing" || steps.length > 0 || between || message.todos || message.proofPoints) && (
    <AgentRun
      steps={steps}
      todos={message.todos}
      proofPoints={proofPoints}
      proofPictureUrls={saved.proofPictureUrls}
      proofTried={message.proofCheckedAt !== undefined}
      canFixPoints={isLast && Boolean(onRetry)}
      added={between}
      waitsFor={helpers && tasks?.some((task) => ["queued", "running"].includes(helperStatus(task, status))) ? "helpers" : undefined}
      status={status}
      startedAt={message._creationTime}
      completedAt={message.completedAt}
      model={message.runModel?.label}
      failed={Boolean(message.stuck) || isFailedRunReply(message.content)}
      onOpenFile={onOpenFile}
      previewErrors={isLast && !message.aside ? { ...previewErrors, sending: fixSending } : undefined}
      outcome={outcome}
      checkpointId={checkpointId}
      revertDisabled={revertDisabled}
      messageId={message._id}
      projectId={message.projectId}
    />
  );

  return (
    <div data-message-id={message._id} className={cn("group/msg relative flex w-full flex-col gap-3", MARGIN)}>
      {run}
      {solo && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Built solo: {solo}</p>}
      {message.pinCheck && <PinCheck check={message.pinCheck} pictures={saved.pinPictures} />}
      {status === "cancelled" && steps.length === 0 && !ending && (
        <p className="text-sm text-muted-foreground">Request cancelled</p>
      )}
      {/* A stopped run may still have changed files. */}
      {status === "cancelled" && (restoreAction || checkpointId || rerunAction) && (
        <MessageActions className="-mt-1.5 -ml-2 gap-0">
          {rerunAction}
          {restoreAction}
          {forkAction}
          {versionAction}
        </MessageActions>
      )}
      {!run && outcome}
      {status === "completed" && isPlan && (
        <Badge variant="outline" className={cn("-mb-1 text-muted-foreground", settle)}>
          <ListChecksIcon />
          Plan
        </Badge>
      )}
      {editingPlan && status === "completed" ? (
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
        // One element from the first live text to the finished reply, so its text never remounts.
        <ReplyText
          projectId={message.projectId}
          messageId={message._id}
          running={status === "processing"}
          text={keptText || (status === "completed" ? replyText : "")}
          className={cn(settle)}
        />
      )}
      {status === "cancelled" && (endedCard || (keptText && (
        <p className="text-xs text-muted-foreground">The run was stopped here.</p>
      )))}
      {/* Apart from the text the run left: code or bold text left open there must not run on into this. */}
      {status === "completed" && keptText && replyText && (
        <ReplyText projectId={message.projectId} messageId={message._id} running={false} text={replyText} />
      )}
      {status !== "processing" && saved.imageUrls && saved.imageUrls.length > 0 && (
        <MessagePictures urls={saved.imageUrls} label="The app when the agent tried it, picture" imageClassName="h-32 w-auto max-w-full" />
      )}
      {status === "completed" && content && (
        <>
          {verdict === "no-changes" && (
            <p className="text-xs text-muted-foreground">No files were changed in this run.</p>
          )}
          {endedCard}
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
          {/* The latest reply's stay in view. An earlier one's wait in the gap under it for a
              pointer, so they take no room; without a pointer they are always there. */}
          <MessageActions
            className={cn(
              "-mt-1.5 -ml-2 gap-0",
              !isLast &&
                GAP_ACTIONS,
              startedProcessing && "animate-in fade-in-0 duration-300 motion-reduce:animate-none",
            )}
          >
            <MessageAction
              label={copied ? "Copied" : "Copy"}
              tooltip={copied ? "Copied" : "Copy"}
              onClick={copy}
              className={MESSAGE_ACTION}
            >
              {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
            </MessageAction>
            {isLast && onRetry && ending?.action.kind !== "retry" && (
              <MessageAction label="Retry" tooltip="Retry" onClick={() => void onRetry()} className={MESSAGE_ACTION}>
                <RotateCcwIcon className="size-4" />
              </MessageAction>
            )}
            {rerunAction}
            {/* The stuck card offers it already. */}
            {!message.stuck && restoreAction}
            {forkAction}
            {versionAction}
          </MessageActions>
          {/* Only under the latest build reply; a plan has "Build this plan". */}
          {isLast && onSuggestion && message.mode !== "plan" && !message.stuck && message.suggestions?.length ? (
            <div className={cn("-mt-1.5 flex flex-col items-start max-md:-mt-3", settle)}>
              {message.suggestions.map((line) => {
                const { label, action } = parseSuggestion(line);
                // The ship card already offers Publish under a first build.
                if (message.firstBuild && action?.kind === "publish") return null;
                return (
                  <Suggestion
                    key={line}
                    variant="link"
                    suggestion={line}
                    onClick={onSuggestion}
                    className="h-auto min-h-7.5 max-w-full shrink justify-start gap-2 rounded-sm px-0 py-1 text-left whitespace-normal text-foreground has-[>svg]:px-0 max-md:min-h-11"
                  >
                    {label}
                    <ArrowUpRightIcon className="size-3.5 text-muted-foreground" aria-hidden />
                  </Suggestion>
                );
              })}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
};
