import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { ArrowUpIcon, ListEndIcon, ListPlusIcon, MessageCircleQuestionMarkIcon } from "lucide-react";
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
import { DOCUMENT_ACCEPT, documentContext, documentLimit, isDocument, readDocument } from "../attached-documents";
import { MAX_CHAT_IMAGE_BYTES, MAX_CHAT_IMAGES } from "../chat-images";
import { useEnhancePrompt } from "../hooks/use-enhance-prompt";
import type { Delivery } from "../message-queue";
import { CHAT_IMAGE_ACCEPT, prepareChatImage, refusedImagesMessage } from "../prepare-chat-image";
import {
  adoptNewChatDraft,
  chatDraftEpoch,
  chatDraftKey,
  readChatDraft,
  setActiveChatDraft,
  updateChatDraft,
  useChatDraft,
} from "../store/chat-drafts";
import { useDraftImages } from "../store/draft-images";
import type { VisionSwitch } from "../vision-switch";
import { AgentModelSelect } from "./agent-model-select";
import { GoalButton } from "./chat-goal";
import { ComposerAttachButton, TOOL_BUTTON } from "./composer-attach-button";
import { ComposerChips, ComposerImageNotes } from "./composer-attachments";
import { ComposerSecretNote } from "./composer-secret-note";
import { ComposerTextMarks } from "./composer-text-marks";
import { ComposerTray } from "./composer-tray";
import { DeliveryMenu } from "./delivery-menu";
import { EnhancePromptButton } from "./enhance-prompt-button";
import { FileMentionMenu, useFileMentionMenu } from "./file-mention-menu";
import { type ComposerMode, PlanModeToggle } from "./plan-mode-toggle";

// Its own chunk, for the first load budget. The placeholder keeps the row still while it loads.
const SupervisionPicker = dynamic(() => import("./supervision-picker").then((mod) => mod.SupervisionPicker), {
  ssr: false,
  loading: () => <span aria-hidden="true" className={TOOL_BUTTON} />,
});

const EffortPicker = dynamic(() => import("./effort-picker").then((mod) => mod.EffortPicker), { ssr: false });

interface ChatComposerProps {
  projectId: Id<"projects">;
  /** Null until the project has a conversation; its draft then moves there. */
  conversationId: Id<"conversations"> | null;
  /** False while "+ New conversation" is still creating, so a switch does not take the pending draft. */
  adoptNewDraft?: boolean;
  /** Throws when the message goes back in the box, images included. */
  onSubmit: (message: PromptInputMessage) => Promise<void>;
  /** A message is on its way, so another can't be sent yet. */
  sending: boolean;
  /** A run is going: a submit waits for its end, goes into it, or is answered beside it, as `delivery` says (ADR 0020, 0024). */
  running: boolean;
  /** The project's files are still being imported: a submit waits for that. */
  importing: boolean;
  delivery: Delivery;
  onDeliveryChange: (delivery: Delivery) => void;
  /** Existing conversation whose messages have not arrived: Send and Enter stay off. */
  waitingForMessages?: boolean;
  mode: ComposerMode;
  /** Unset in a lead chat, whose mode can't be chosen. */
  onModeChange?: (mode: ComposerMode) => void;
  swarmEnabled: boolean;
  model: AgentModelChoice;
  onModelChange: (model: AgentModelChoice) => void;
  acceptsImages: boolean;
  visionSwitch?: VisionSwitch;
  /** Opens the goal's dialog; left out while a goal can't start here. */
  onSetGoal?: () => void;
  /** Notices above the box: approvals and credits. */
  notices: ReactNode;
  /** What is happening now, joined to the top of the box: the run, the waiting messages, a failed send. */
  children: ReactNode;
}

/** Puts text files in the draft they were given to, also when another chat is open by the time they are read. */
const attachDocuments = async (draftKey: string, files: File[]) => {
  const epoch = chatDraftEpoch();
  for (const file of files) {
    const read = await readDocument(file);
    // Signed out meanwhile: nothing may be written back.
    if (chatDraftEpoch() !== epoch) return;
    const { contexts } = readChatDraft(draftKey);
    const refused = "refused" in read ? read.refused : documentLimit(contexts, file.name, read.text);
    if (refused) toast.error(refused);
    else if ("text" in read) updateChatDraft(draftKey, { contexts: [...contexts, documentContext(file.name, read.text)] });
  }
};

/** Tells the toasts of a phone how high the message box is, so they stay above it: see ui/sonner.tsx. */
const shareHeight = (composer: HTMLDivElement) => {
  const root = document.documentElement.style;
  const observer = new ResizeObserver(() => root.setProperty("--chat-composer-height", `${composer.offsetHeight}px`));
  observer.observe(composer);
  return () => {
    observer.disconnect();
    root.removeProperty("--chat-composer-height");
  };
};

/**
 * The chat's message box. It alone reads the draft, so typing re-renders this
 * and not the messages above it.
 */
export const ChatComposer = (props: ChatComposerProps) => {
  const { projectId, conversationId, notices, children, adoptNewDraft = true } = props;
  const draftKey = chatDraftKey(projectId, conversationId);
  const draft = useChatDraft(draftKey);
  const images = useDraftImages(draftKey);
  const setText = (text: string) => updateChatDraft(draftKey, { text, unconfirmed: undefined });
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const slashMenu = useSkillSlashMenu(projectId, draft.text, setText);
  const fileMenu = useFileMentionMenu(projectId, draft.text, setText, textareaRef);
  const keyboardInset = useKeyboardInset();
  const takeDocuments = useCallback(
    (files: File[]) => {
      void attachDocuments(draftKey, files.filter(isDocument));
      return files.filter((file) => !isDocument(file));
    },
    [draftKey],
  );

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
      ref={shareHeight}
      className="chat-composer px-3 pb-[max(12px,env(safe-area-inset-bottom))]"
      style={keyboardInset ? { paddingBottom: keyboardInset } : undefined}
    >
      {notices}
      <ComposerTray>{children}</ComposerTray>
      <div className="relative">
        {slashMenu.open && <SkillSlashMenu menu={slashMenu} />}
        {fileMenu.open && <FileMentionMenu menu={fileMenu} />}
        <span aria-live="polite" className="sr-only">{slashMenu.announcement || fileMenu.announcement}</span>
        <PromptInput
          onSubmit={props.onSubmit}
          accept={`${CHAT_IMAGE_ACCEPT},${DOCUMENT_ACCEPT}`}
          takeFiles={takeDocuments}
          multiple
          maxFiles={MAX_CHAT_IMAGES}
          maxFileSize={MAX_CHAT_IMAGE_BYTES}
          prepareFile={prepareChatImage}
          fileState={[images.files, images.setFiles]}
          onError={({ code, files }) =>
            toast.error(
              code === "max_files"
                ? `Attach up to ${MAX_CHAT_IMAGES} images per message.`
                : refusedImagesMessage(code, files),
            )
          }
        >
          <ComposerBox {...props} draftKey={draftKey} draft={draft} images={images} setText={setText} textareaRef={textareaRef} slashMenu={slashMenu} fileMenu={fileMenu} />
        </PromptInput>
      </div>
    </div>
  );
};

/**
 * The font and room of the text, shared with the marks behind it.
 * 16 px where a finger taps it: iOS zooms the page into anything smaller.
 */
const TEXT = "px-4 pt-3.25 pb-1 text-base/6 md:text-[15px]/6 pointer-coarse:text-base/6";

/** The box itself: attachments, text, and the row of actions. Inside PromptInput, which shows the images. */
const ComposerBox = ({
  projectId,
  sending,
  running,
  importing,
  delivery,
  onDeliveryChange,
  waitingForMessages,
  mode,
  onModeChange,
  swarmEnabled,
  model,
  onModelChange,
  acceptsImages,
  visionSwitch,
  onSetGoal,
  draftKey,
  draft,
  images,
  setText,
  textareaRef,
  slashMenu,
  fileMenu,
}: ChatComposerProps & {
  draftKey: string;
  draft: ReturnType<typeof useChatDraft>;
  images: ReturnType<typeof useDraftImages>;
  setText: (text: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  slashMenu: ReturnType<typeof useSkillSlashMenu>;
  fileMenu: ReturnType<typeof useFileMentionMenu>;
}) => {
  const { text, contexts, elements } = draft;
  const enhancer = useEnhancePrompt(text, setText);
  const imageCount = images.files.length;

  // Browsers without `field-sizing` (older iOS) keep a textarea at its minimum height.
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || CSS.supports("field-sizing", "content")) return;
    textarea.style.height = "auto";
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [text, textareaRef]);

  const steers = running && delivery === "steer";
  const asks = running && delivery === "aside";
  const queues = running || importing;
  const isEmpty = !text && contexts.length === 0 && elements.length === 0 && imageCount === 0;
  const preparing = images.files.some((file) => file.prepare);

  return (
    <>
      <PromptInputBody>
        <span role="status" className="sr-only">
          {imageCount > 0 && (preparing ? "Preparing pictures" : `${imageCount} ${imageCount === 1 ? "picture" : "pictures"} attached`)}
        </span>
        <ComposerChips draftKey={draftKey} draft={draft} />
        <ComposerImageNotes
          draftKey={draftKey}
          lostImages={images.lost}
          acceptsImages={acceptsImages}
          visionSwitch={visionSwitch}
          onSwitchModel={(choice) => {
            onModelChange(choice);
            // The switch button unmounts; keep focus in the composer.
            textareaRef.current?.focus();
          }}
        />
        <ComposerSecretNote projectId={projectId} draftKey={draftKey} text={text} textareaRef={textareaRef} />
        <div className="relative flex w-full flex-1 flex-col">
          {!enhancer.isEnhancing && <ComposerTextMarks text={text} textareaRef={textareaRef} className={TEXT} />}
          <PromptInputTextarea
            ref={textareaRef}
            placeholder="Describe a change or ask a question…"
            className={cn("relative min-h-15.5 max-md:max-h-36 max-md:min-h-10.5", TEXT)}
            onChange={(event) => {
              setText(event.target.value);
              fileMenu.onType(event);
            }}
            onSelect={fileMenu.onSelectionChange}
            onKeyDown={(event) => {
              // Send stays disabled until the POST finishes; Enter should still say why.
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                sending &&
                !slashMenu.open &&
                !fileMenu.open &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                toast.info("Wait until this message finishes sending.");
                return;
              }
              if (
                onModeChange && isComposerPlanKey(event.nativeEvent, event.currentTarget) &&
                !event.defaultPrevented && !enhancer.isEnhancing && mode !== "swarm"
              ) {
                event.preventDefault();
                onModeChange(mode === "plan" ? "build" : "plan");
                return;
              }
              slashMenu.onKeyDown(event);
              fileMenu.onKeyDown(event);
            }}
            value={text}
            disabled={enhancer.isEnhancing}
          />
        </div>
      </PromptInputBody>
      <PromptInputFooter className="flex-col items-stretch gap-1 px-2 pt-0 pb-2">
        {onModeChange && <PlanModeToggle mode={mode} onModeChange={onModeChange} swarm={swarmEnabled} />}
        <div className="flex items-center">
          <AgentModelSelect
            withIcons
            // The name, or the vendor's mark alone where the name would be cut to a letter or two:
            // on a phone, and beside the wider buttons of a run. A screen reader still gets the name.
            triggerClassName={cn(
              "w-auto shrink-[99] gap-1.5 rounded-sm px-2 text-[13px] font-semibold text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[size=sm]:h-8.5 [&>svg]:size-3.5 [&>svg]:text-muted-foreground [&>svg]:opacity-100 max-md:data-[size=sm]:h-11 pointer-coarse:data-[size=sm]:h-11",
              running
                ? "min-w-12 [&_[data-slot=select-value]_.truncate]:sr-only"
                : "min-w-12 max-md:[&_[data-slot=select-value]_.truncate]:sr-only md:[&_[data-slot=select-value]_[aria-hidden]]:hidden",
            )}
            value={model}
            onValueChange={onModelChange}
          />
          <EffortPicker projectId={projectId} model={model} />
          <SupervisionPicker projectId={projectId} />
          <PromptInputTools className="ml-auto min-w-0 gap-0">
            <ComposerAttachButton />
            {onSetGoal && <GoalButton onClick={onSetGoal} />}
            {/* Keyed, so moving to another conversation drops words still being heard. */}
            <PromptInputSpeechButton key={draftKey} onTranscriptionChange={setText} className={TOOL_BUTTON} />
            <EnhancePromptButton enhancer={enhancer} value={text} className={TOOL_BUTTON} />
          </PromptInputTools>
          <div className={cn("ml-1.5 flex shrink-0 rounded-[9px]", running && "bg-muted")}>
            <Tooltip>
              <TooltipTrigger asChild>
                <PromptInputSubmit
                  size="sm"
                  variant={running ? "ghost" : "default"}
                  disabled={
                    enhancer.isEnhancing || sending || preparing || images.loading || waitingForMessages || isEmpty || imageCount > MAX_CHAT_IMAGES || (imageCount > 0 && !acceptsImages)
                  }
                  aria-label={asks ? "Ask now" : steers ? "Add to this work" : queues ? "Queue message" : "Send"}
                  className={cn(
                    "h-8.5 gap-1.5 rounded-[9px] px-3 text-[13.5px] font-semibold has-[>svg]:px-3 max-md:h-11 pointer-coarse:h-11 disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100",
                    running ? "rounded-r-none pr-2 text-brand-text hover:text-brand-text has-[>svg]:pr-2" : "w-8.5 max-md:w-11 pointer-coarse:w-11 md:@md:w-auto md:@md:min-w-18.5",
                  )}
                >
                  {/* On a phone and in a narrow panel the other buttons and the model's name need the room. */}
                  {asks ? "Ask" : steers ? "Add" : queues ? "Queue" : <span className="hidden md:@md:inline">Send</span>}
                  {asks ? <MessageCircleQuestionMarkIcon className="size-4 max-md:hidden" /> : steers ? <ListPlusIcon className="size-4 max-md:hidden" /> : queues ? <ListEndIcon className="size-4 max-md:hidden" /> : <ArrowUpIcon className="size-4" />}
                </PromptInputSubmit>
              </TooltipTrigger>
              <TooltipContent>
                {asks
                  ? "Ask now (Enter). The run goes on."
                  : steers
                    ? "Add to this work (Enter)"
                    : running
                      ? "Queue (Enter). It waits until this run ends."
                      : importing
                        ? "Queue (Enter). It starts when the import is done."
                      : "Send (Enter). Shift+Enter starts a new line."}
              </TooltipContent>
            </Tooltip>
            {running && <DeliveryMenu delivery={delivery} onDeliveryChange={onDeliveryChange} />}
          </div>
        </div>
      </PromptInputFooter>
    </>
  );
};
