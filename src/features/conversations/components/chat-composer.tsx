import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { ArrowUpIcon, ListEndIcon } from "lucide-react";
import { toast } from "sonner";

import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  type PromptInputMessage,
  PromptInputSpeechButton,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from "@/components/ai-elements/prompt-input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { SkillSlashMenu, useSkillSlashMenu } from "@/features/skills/components/skill-slash-menu";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { isComposerPlanKey } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { AgentModelChoice } from "../agent-models";
import { CHAT_IMAGE_TYPES, MAX_CHAT_IMAGE_BYTES, MAX_CHAT_IMAGES } from "../chat-images";
import { useEnhancePrompt } from "../hooks/use-enhance-prompt";
import {
  adoptNewChatDraft,
  chatDraftKey,
  setActiveChatDraft,
  updateChatDraft,
  useChatDraft,
} from "../store/chat-drafts";
import type { VisionSwitch } from "../vision-switch";
import { AgentModelSelect } from "./agent-model-select";
import {
  ComposerAttachButton,
  ComposerChips,
  ComposerImageNotes,
  TOOL_BUTTON,
  useDraftImageCount,
} from "./composer-attachments";
import { ComposerTray } from "./composer-tray";
import { EnhancePromptButton } from "./enhance-prompt-button";
import { type ComposerMode, PlanModeToggle } from "./plan-mode-toggle";

interface ChatComposerProps {
  projectId: Id<"projects">;
  /** Null until the project has a conversation; its draft then moves there. */
  conversationId: Id<"conversations"> | null;
  /** False while "+ New conversation" is still creating, so a switch does not take the pending draft. */
  adoptNewDraft?: boolean;
  /** Throws to keep the attached images. */
  onSubmit: (message: PromptInputMessage) => Promise<void>;
  /** A message is on its way, so another can't be sent yet. */
  sending: boolean;
  /** A run is going: a submit queues one follow-up instead (#257). */
  running: boolean;
  /** Existing conversation whose messages have not arrived: Send and Enter stay off. */
  waitingForMessages?: boolean;
  mode: ComposerMode;
  onModeChange: (mode: ComposerMode) => void;
  swarmEnabled: boolean;
  model: AgentModelChoice;
  onModelChange: (model: AgentModelChoice) => void;
  acceptsImages: boolean;
  visionSwitch?: VisionSwitch;
  /** Notices above the box: approvals and credits. */
  notices: ReactNode;
  /** What is happening now, joined to the top of the box: the run, the queued message, a failed send. */
  children: ReactNode;
}

/**
 * The chat's message box. It alone reads the draft, so typing re-renders this
 * and not the messages above it.
 */
export const ChatComposer = (props: ChatComposerProps) => {
  const { projectId, conversationId, running, mode, model, notices, children, adoptNewDraft = true } = props;
  const draftKey = chatDraftKey(projectId, conversationId);
  const draft = useChatDraft(draftKey);
  const setText = (text: string) => updateChatDraft(draftKey, { text, unconfirmed: undefined });
  const slashMenu = useSkillSlashMenu(projectId, draft.text, setText);
  const keyboardInset = useKeyboardInset();

  // Whatever was written before the first conversation existed belongs to it. That covers the
  // first send and "New conversation", and a failed first send that comes back here.
  const newDraft = useChatDraft(chatDraftKey(projectId, null));
  useEffect(() => {
    if (conversationId && adoptNewDraft) adoptNewChatDraft(projectId, conversationId);
  }, [projectId, conversationId, newDraft, adoptNewDraft]);

  useEffect(() => {
    setActiveChatDraft(draftKey);
    return () => setActiveChatDraft(null);
  }, [draftKey]);

  return (
    <div
      className="chat-composer px-3 pt-1 pb-[max(10px,env(safe-area-inset-bottom))]"
      style={keyboardInset ? { paddingBottom: keyboardInset } : undefined}
    >
      {notices}
      <ComposerTray>{children}</ComposerTray>
      <div className="relative mt-2">
        {slashMenu.open && (
          <SkillSlashMenu
            items={slashMenu.items}
            activeName={slashMenu.activeName}
            onActiveChange={slashMenu.setActive}
            onSelect={slashMenu.select}
          />
        )}
        <PromptInput
          onSubmit={props.onSubmit}
          accept={CHAT_IMAGE_TYPES.join(",")}
          multiple
          maxFiles={MAX_CHAT_IMAGES}
          maxFileSize={MAX_CHAT_IMAGE_BYTES}
          onError={({ code }) =>
            toast.error(
              code === "max_files"
                ? `Attach up to ${MAX_CHAT_IMAGES} images per message.`
                : `Images must be PNG, JPEG, WebP or GIF, up to ${MAX_CHAT_IMAGE_BYTES / 1024 / 1024} MB.`,
            )
          }
        >
          <ComposerBox {...props} draftKey={draftKey} draft={draft} setText={setText} slashMenu={slashMenu} />
        </PromptInput>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1">
        <AgentModelSelect
          triggerClassName="w-auto min-w-16 rounded-lg px-2 text-[13px] focus-visible:ring-2 focus-visible:ring-ring max-md:data-[size=sm]:h-11 pointer-coarse:data-[size=sm]:h-11"
          value={model}
          onValueChange={props.onModelChange}
        />
        <PlanModeToggle mode={mode} onModeChange={props.onModeChange} swarm={props.swarmEnabled} />
      </div>
      {running && (
        <p className="px-2 pt-1 text-xs text-muted-foreground">
          {draft.followUp && draft.text
            ? "One message can wait at a time. Edit or remove the queued one to replace it."
            : "Your next message waits until this run ends, with the model and mode picked here."}
        </p>
      )}
    </div>
  );
};

/** The box itself: attachments, text, and the row of actions. Inside PromptInput, which holds the images. */
const ComposerBox = ({
  projectId,
  sending,
  running,
  waitingForMessages,
  mode,
  onModeChange,
  onModelChange,
  acceptsImages,
  visionSwitch,
  draftKey,
  draft,
  setText,
  slashMenu,
}: ChatComposerProps & {
  draftKey: string;
  draft: ReturnType<typeof useChatDraft>;
  setText: (text: string) => void;
  slashMenu: ReturnType<typeof useSkillSlashMenu>;
}) => {
  const { text, contexts, elements, followUp } = draft;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const enhancer = useEnhancePrompt(text, setText);
  const imageCount = useDraftImageCount(
    draftKey,
    (previous) => previous === chatDraftKey(projectId, null),
  );

  // Browsers without `field-sizing` (older iOS) keep a textarea at its minimum height.
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || CSS.supports("field-sizing", "content")) return;
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [text]);

  const isEmpty = !text && contexts.length === 0 && elements.length === 0 && imageCount === 0;

  return (
    <>
      <PromptInputBody>
        <ComposerChips draftKey={draftKey} draft={draft} />
        <ComposerImageNotes
          draftKey={draftKey}
          lostImages={draft.imageCount}
          acceptsImages={acceptsImages}
          running={running}
          visionSwitch={visionSwitch}
          onSwitchModel={(choice) => {
            onModelChange(choice);
            // The switch button unmounts; keep focus in the composer.
            textareaRef.current?.focus();
          }}
        />
        <PromptInputTextarea
          ref={textareaRef}
          placeholder="Describe a change or ask a question…"
          // 16 px where a finger taps it: iOS zooms the page into anything smaller.
          className="min-h-16 px-3.5 pt-3 pb-1 text-base/6 max-md:max-h-36 md:text-[15px]/6 pointer-coarse:text-base/6"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // Send stays disabled until the POST finishes; Enter should still say why.
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              sending &&
              !running &&
              !slashMenu.open &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              toast.info("Wait until this message finishes sending.");
              return;
            }
            if (
              isComposerPlanKey(event.nativeEvent, event.currentTarget) &&
              !event.defaultPrevented && !enhancer.isEnhancing && mode !== "swarm"
            ) {
              event.preventDefault();
              onModeChange(mode === "plan" ? "build" : "plan");
              return;
            }
            slashMenu.onKeyDown(event);
          }}
          value={text}
          disabled={enhancer.isEnhancing}
        />
      </PromptInputBody>
      <PromptInputFooter className="px-1.5 pt-0.5 pb-1.5">
        <PromptInputTools className="gap-0.5">
          <ComposerAttachButton />
          {/* Keyed, so moving to another conversation drops words still being heard. */}
          <PromptInputSpeechButton key={draftKey} onTranscriptionChange={setText} className={TOOL_BUTTON} />
          <EnhancePromptButton enhancer={enhancer} value={text} className={TOOL_BUTTON} />
        </PromptInputTools>
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="hidden text-xs font-normal @[480px]:inline pointer-coarse:hidden">
            {running ? "Enter to queue" : "Enter to send, Shift+Enter for a new line"}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <PromptInputSubmit
                size="sm"
                variant={running ? "outline" : "default"}
                disabled={
                  enhancer.isEnhancing ||
                  (running
                    ? Boolean(followUp) || !text.trim()
                    : sending || waitingForMessages || isEmpty || (imageCount > 0 && !acceptsImages))
                }
                aria-label={running ? "Queue message" : "Send"}
                className={cn(
                  "h-9 min-w-20 rounded-lg font-medium max-md:h-11 pointer-coarse:h-11 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
                  running && "border-brand/40 bg-card text-brand-text hover:text-brand-text dark:border-brand/40 dark:bg-card disabled:border-transparent",
                )}
              >
                {running ? "Queue" : "Send"}
                {running ? <ListEndIcon className="size-4" /> : <ArrowUpIcon className="size-4" />}
              </PromptInputSubmit>
            </TooltipTrigger>
            <TooltipContent>{running ? "Queue (Enter)" : "Send (Enter)"}</TooltipContent>
          </Tooltip>
        </div>
      </PromptInputFooter>
    </>
  );
};
