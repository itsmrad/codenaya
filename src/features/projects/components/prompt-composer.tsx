"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useReducedMotion } from "motion/react";
import { Loader2Icon, XIcon } from "lucide-react";
import { toast } from "sonner";

import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputSpeechButton,
  PromptInputTextarea,
  PromptInputTools,
  type PromptInputFileState,
  type PromptInputMessage,
  type PromptInputProps,
} from "@/components/ai-elements/prompt-input";
import type { ProjectFramework } from "../utils/project-framework";
import { PROMPT_EXAMPLES } from "../utils/prompt-examples";
import { MAX_CHAT_IMAGES, MAX_CHAT_IMAGE_BYTES } from "@/features/conversations/chat-images";
import { CHAT_IMAGE_ACCEPT, prepareChatImage, refusedImagesMessage } from "@/features/conversations/prepare-chat-image";
import { AgentModelSelect } from "@/features/conversations/components/agent-model-select";
import { ComposerAttachButton } from "@/features/conversations/components/composer-attach-button";
import { EnhancePromptButton } from "@/features/conversations/components/enhance-prompt-button";
import { FreeLimitsNote } from "@/features/billing/components/free-limits-note";
import { PlanUsageNote } from "@/features/ai-providers/components/plan-usage-note";
import { LowCreditsNotice } from "@/features/conversations/components/low-credits-notice";
import { type ComposerMode, PlanModeToggle } from "@/features/conversations/components/plan-mode-toggle";
import { StyleButton } from "@/features/conversations/components/style-button";
import type { DesignKitName } from "@/features/conversations/design-kits";
import { useAgentModel } from "@/features/conversations/hooks/use-agent-model";
import { useSwarmEnabled } from "@/features/conversations/hooks/use-agent-tasks";
import { useEnhancePrompt } from "@/features/conversations/hooks/use-enhance-prompt";
import { MENU_CONTENT, MenuHeader } from "@/components/menu-chrome";
import { cn } from "@/lib/utils";
import { isComposerPlanKey } from "@/lib/shortcuts";

/**
 * Types the examples out one after another, the first one already written. Callers pause it while
 * the box is focused or has text, and when the user prefers reduced motion.
 * It also rests while the box is off screen or the tab is hidden. The letters go straight into the
 * box, whose `placeholder` prop stays the first example: as state, each would render the composer.
 */
const useTypedPlaceholder = (enabled: boolean, box: RefObject<HTMLTextAreaElement | null>) => {
  useEffect(() => {
    if (!enabled) return;
    let idea = 0;
    let length = PROMPT_EXAMPLES[0].length;
    let pause = 0;
    let onScreen = true;
    const watch = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; });
    if (box.current) watch.observe(box.current);
    const id = window.setInterval(() => {
      if (!onScreen || document.hidden || !box.current) return;
      const target = PROMPT_EXAMPLES[idea];
      if (length < target.length) {
        length += 1;
      } else if (pause < 25) {
        pause += 1;
        return;
      } else {
        idea = (idea + 1) % PROMPT_EXAMPLES.length;
        length = 0;
        pause = 0;
      }
      box.current.placeholder = PROMPT_EXAMPLES[idea].slice(0, length);
    }, 60);
    return () => {
      window.clearInterval(id);
      watch.disconnect();
    };
  }, [enabled, box]);
};

/** What the next run costs, under the dashboard composer: credits running low (#643), or the user's ChatGPT plan. */
const ComposerCostNotice = ({ mode }: { mode: ComposerMode }) => {
  const [agentModel] = useAgentModel();
  if (agentModel.keyId) return <PlanUsageNote keyId={agentModel.keyId} />;
  return <LowCreditsNotice modelId={agentModel.modelId} swarmMode={mode === "swarm"} />;
};

/** The agent model chip; its own component so signed-out composers skip its queries. */
const ComposerModelSelect = ({ disabled }: { disabled: boolean }) => {
  const [agentModel, setAgentModel] = useAgentModel();
  return (
    // Gives way first; the tooltip keeps a long name readable.
    <div className="min-w-0 @max-[600px]:flex-1">
      <AgentModelSelect
        value={agentModel}
        onValueChange={setAgentModel}
        disabled={disabled}
        contentClassName={MODEL_MENU}
        withIcons
        // Pinned to the list's top and bottom while the models scroll between them.
        header={<MenuHeader className="sticky top-0 z-10 bg-muted">Agent model</MenuHeader>}
        footer={
          <p className="sticky bottom-0 z-10 border-t border-border bg-popover px-3 py-2 text-xs text-muted-foreground">
            Shared with the chat · switch any time
          </p>
        }
        triggerClassName={cn(TOOL, "w-auto data-[size=sm]:h-9 border-0 shadow-none text-foreground aria-expanded:bg-muted dark:hover:bg-muted @max-[330px]:[&_[data-slot=select-value]_svg]:hidden @max-[330px]:px-1.5")}
      />
    </div>
  );
};

/** The model list in the menu look (menu-chrome): plain group labels, brand highlight. */
const MODEL_MENU = cn(
  MENU_CONTENT,
  "model-menu",
  "[&_[data-slot=select-label]]:text-xs [&_[data-slot=select-item]]:py-2 [&_[data-slot=select-item]]:text-[13px] [&_[data-slot=select-item]:focus]:bg-brand/[0.07]",
);

const TOOL =
  "h-9 gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

interface PromptComposerProps {
  initialPrompt?: string;
  initialMode?: ComposerMode;
  /** Preserve landing/template choices; otherwise let the prompt decide. */
  initialFramework?: ProjectFramework;
  initialDesignKit?: DesignKitName;
  /** Resolves to true when the prompt was accepted; the box is then cleared. */
  onSubmit: (prompt: string, mode: ComposerMode, framework?: ProjectFramework, designKit?: DesignKitName, planFirst?: boolean) => Promise<boolean>;
  isSubmitting?: boolean;
  /** Show the agent model chip (shares the chat's saved choice). */
  showModelSelect?: boolean;
  /** Off on the landing page: Enhance and dictation need an account. */
  signedIn?: boolean;
  /** Extra toolbar items, e.g. the landing page's signed-out model picker. */
  tools?: ReactNode;
  /** Shown instead of the ideas that type themselves out. */
  placeholder?: string;
  /** Set to take pictures with the prompt. */
  pictures?: PromptPictures;
  autoFocus?: boolean;
  className?: string;
}

/** As in the chat, but without its text files. */
const PICTURE_LIMITS: Partial<PromptInputProps> = {
  accept: CHAT_IMAGE_ACCEPT,
  multiple: true,
  maxFiles: MAX_CHAT_IMAGES,
  maxFileSize: MAX_CHAT_IMAGE_BYTES,
  prepareFile: prepareChatImage,
  onError: ({ code, files }) =>
    toast.error(
      code === "max_files"
        ? `Attach up to ${MAX_CHAT_IMAGES} images per message.`
        : refusedImagesMessage(code, files, "pictures"),
    ),
};

export interface PromptPictures {
  /** Kept by the caller, past a submit that takes the box off the screen. */
  fileState: PromptInputFileState;
  /** They can't be sent now: still being read back, or the model can't read them. */
  blocked?: boolean;
  /** Instead of the plain attach button. */
  button?: ReactNode;
  /** Shows them above the text. */
  render: (focusBox: () => void) => ReactNode;
}

/** A component of its own, so the box's ref is not handed on while rendering. */
const PicturesRow = ({ render, focusBox }: Pick<PromptPictures, "render"> & { focusBox: () => void }) => render(focusBox);

/**
 * The "describe what to build" box: the prompt, and under it the mode, the model, Enhance,
 * dictation and Start; a narrow box gives the modes a row of their own. Used by the dashboard,
 * the new-project dialog and the landing page, which dresses it in hero.css.
 */
export const PromptComposer = ({
  initialPrompt = "",
  initialMode = "build",
  initialFramework,
  initialDesignKit,
  onSubmit,
  isSubmitting = false,
  showModelSelect = true,
  signedIn = true,
  tools,
  placeholder,
  pictures,
  autoFocus,
  className,
}: PromptComposerProps) => {
  const [input, setInput] = useState(initialPrompt);
  const [isFocused, setIsFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const enhancer = useEnhancePrompt(input, setInput);
  const isBusy = isSubmitting || enhancer.isEnhancing;
  const reduceMotion = useReducedMotion();
  useTypedPlaceholder(!placeholder && !reduceMotion && !input && !isFocused, textareaRef);
  const [chosenMode, setMode] = useState<ComposerMode>(initialMode);
  const swarmEnabled = useSwarmEnabled();
  // Swarm switched off mid-draft falls back to Build, as in the chat.
  const mode = chosenMode === "swarm" && !swarmEnabled ? "build" : chosenMode;

  const [designKit, setDesignKit] = useState(initialDesignKit);
  // A plan is not built from a kit, so the button is hidden there.
  const stylable = mode !== "plan";

  const files = pictures?.fileState[0] ?? [];
  const picturesHoldStart = Boolean(pictures?.blocked) || files.length > MAX_CHAT_IMAGES || files.some((file) => file.prepare);

  // Without `files` from "Plan pages first", which is not a submit of the box.
  const handleSubmit = async (message: Pick<PromptInputMessage, "text"> & Partial<PromptInputMessage>, planFirst?: boolean) => {
    if (!message.text.trim() || isBusy || picturesHoldStart) return;
    if (await onSubmit(message.text, mode, initialFramework, stylable ? designKit : undefined, planFirst)) {
      setInput("");
      setDesignKit(undefined);
    } else if (message.files?.length) {
      // PromptInput drops the files of a submit that ends well.
      throw new Error("Not started");
    }
  };

  const fill = (prompt: string) => {
    setInput(prompt);
    textareaRef.current?.focus();
  };

  return (
    <div className={cn("@container isolate w-full text-left", className)}>
      <div
        data-testid="prompt-composer"
        className="composer-window relative rounded-xl border border-input bg-card p-2 shadow-card transition-[box-shadow,border-color] duration-150 has-[textarea:focus]:border-ring has-[textarea:focus]:ring-[3px] has-[textarea:focus]:ring-ring/20 motion-reduce:transition-none"
      >
        <PromptInput
          onSubmit={(message) => handleSubmit(message)}
          {...(pictures && { ...PICTURE_LIMITS, fileState: pictures.fileState })}
        >
          <PromptInputBody>
            {/* pr-10: room for Clear, in the corner. */}
            {pictures && <div className="w-full pr-10 empty:hidden"><PicturesRow render={pictures.render} focusBox={() => textareaRef.current?.focus()} /></div>}
            <PromptInputTextarea
              ref={textareaRef}
              aria-label="Describe what you want to build"
              placeholder={placeholder ?? PROMPT_EXAMPLES[0]}
              className="min-h-18 py-2 pr-10 pl-2.5 text-base/6 placeholder:text-muted-foreground md:text-base/6 @[600px]:min-h-36"
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(event) => {
                if (isComposerPlanKey(event.nativeEvent, event.currentTarget) && !isBusy && mode !== "swarm") {
                  event.preventDefault();
                  setMode((current) => current === "plan" ? "build" : "plan");
                }
              }}
              onFocus={() => setIsFocused(true)}
              onBlur={() => setIsFocused(false)}
              value={input}
              disabled={isBusy}
              autoFocus={autoFocus}
            />
          </PromptInputBody>

          <PromptInputFooter className={cn("h-9 gap-1 p-0!", signedIn && "@max-[600px]:h-auto @max-[600px]:flex-wrap")}>
            <PromptInputTools
              data-testid="prompt-composer-tools"
              className={cn("min-w-0 flex-1", signedIn && "@max-[600px]:contents")}
            >
              {/* The chat's mode radios; Swarm only while the kill switch is on. */}
              <div className={cn("flex min-w-0 shrink-9 items-center gap-1", signedIn && "@max-[600px]:w-full @max-[600px]:*:data-[slot=radio-group]:grow")}>
                <PlanModeToggle
                  mode={mode}
                  onModeChange={setMode}
                  swarm={swarmEnabled}
                  disabled={isSubmitting}
                  size="sm"
                />
                {stylable && (
                  <StyleButton
                    value={designKit}
                    onValueChange={setDesignKit}
                    words={input}
                    disabled={isSubmitting}
                    className={cn(
                      TOOL,
                      // Its name gives way first; a finger gets 44px.
                      "relative min-w-0 text-sm text-foreground pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1",
                      // One row for everything there: the picture alone until there is room.
                      !signedIn && "@max-[560px]:[&>span]:hidden",
                    )}
                  />
                )}
                {/* In the style button's place: a list of pages to edit before the first build (#351). */}
                {signedIn && !stylable && (
                  <button
                    type="button"
                    disabled={isBusy || !input.trim() || picturesHoldStart}
                    onClick={() => void handleSubmit({ text: input }, true)}
                    className={cn(TOOL, "relative min-w-0 text-foreground pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1")}
                  >
                    <span className="block truncate">Plan pages first</span>
                  </button>
                )}
                {/* Here, so the row with the model's name stays as it was. */}
                {pictures && (pictures.button ?? (
                  <ComposerAttachButton
                    label="Attach pictures"
                    hint="Attach pictures"
                    className={cn(TOOL, "w-9 shrink-0 px-0 has-[>svg]:px-0")}
                  />
                ))}
              </div>
              {tools}
              {showModelSelect && <ComposerModelSelect disabled={isSubmitting} />}
            </PromptInputTools>

            {/* shrink-0: the model gives way first, so Start never leaves the box. */}
            <div data-testid="prompt-composer-actions" className="flex shrink-0 items-center gap-1.5 @max-[330px]:gap-0">
              {/* Signed-in composers only; not the landing page (#301). */}
              {signedIn && (
                <EnhancePromptButton
                  enhancer={enhancer}
                  value={input}
                  disabled={isSubmitting}
                  showLabel
                  className={cn(TOOL, "[&_svg]:size-4 @max-[330px]:px-2 @max-[330px]:has-[>svg]:px-2")}
                />
              )}
              {signedIn && !isSubmitting && (
                <PromptInputSpeechButton
                  textareaRef={textareaRef}
                  onTranscriptionChange={setInput}
                  className={cn(TOOL, "w-9 px-0 has-[>svg]:px-0 @max-[330px]:w-8")}
                />
              )}
              {/* In the writing area's corner, so the row does not move when the first letter lands. */}
              <button
                type="button"
                aria-label="Clear prompt"
                onClick={() => fill("")}
                disabled={isBusy || !input}
                className={cn(TOOL, "absolute top-0 right-0 flex w-9 items-center justify-center px-0 disabled:invisible")}
              >
                <XIcon className="size-3.5" />
              </button>
              <PromptInputSubmit
                disabled={!input.trim() || isBusy || picturesHoldStart}
                aria-label={isSubmitting ? "Starting" : "Start"}
                className="h-9 w-auto rounded-lg px-4 text-sm/[1.333] font-semibold disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 @max-[330px]:px-3"
              >
                <span>{isSubmitting ? "Starting" : "Start"}</span>
                {isSubmitting && <Loader2Icon className="size-3.5 animate-spin" />}
              </PromptInputSubmit>
            </div>
          </PromptInputFooter>
        </PromptInput>
      </div>
      {signedIn && showModelSelect && <ComposerCostNotice mode={mode} />}
      {signedIn && showModelSelect && <FreeLimitsNote />}
    </div>
  );
};
