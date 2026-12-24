import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { ImageOffIcon, ImagePlusIcon, Loader2Icon, PencilIcon, SquareMousePointerIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import {
  PromptInputButton,
  usePromptInputAttachments,
} from "@/components/ai-elements/prompt-input";

import { FileTypeIcon } from "@/components/file-type-icon";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import type { AgentModelChoice } from "../agent-models";
import { nextNoteNumber } from "../picture-notes";
import { elementLabel } from "../selected-elements";
import { type ChatDraft, appendChatDraftText, updateChatDraft } from "../store/chat-drafts";
import type { VisionSwitch } from "../vision-switch";
import { PictureMarkup } from "./picture-markup";

/**
 * What goes with the message, shown above its text: images, code selections and
 * preview elements, each removable by mouse, touch or keyboard. Picking, pasting
 * and dropping images, and their type, size and count limits, are PromptInput's;
 * these render inside it and read its attachments.
 */

/** An icon button in the composer: 36 px with a mouse, 44 px where a finger is likely. */
export const TOOL_BUTTON =
  "size-8 rounded-sm text-muted-foreground hover:text-foreground max-md:h-11 max-md:w-10 pointer-coarse:h-11 pointer-coarse:w-10";

export const ComposerAttachButton = () => {
  const { openFileDialog } = usePromptInputAttachments();

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <PromptInputButton
          aria-label="Attach images"
          className={TOOL_BUTTON}
          onClick={openFileDialog}
        >
          <ImagePlusIcon className="size-4" />
        </PromptInputButton>
      </TooltipTrigger>
      <TooltipContent>Attach images</TooltipContent>
    </Tooltip>
  );
};

const Chip = ({
  icon,
  name,
  detail,
  title,
  action,
  onRemove,
}: {
  icon: ReactNode;
  name: string;
  detail?: string;
  title?: string;
  /** One more button, before Remove. */
  action?: ReactNode;
  onRemove: () => void;
}) => (
  <li className="flex h-9 min-w-0 max-w-full items-center gap-2 rounded-lg bg-secondary pl-2 text-[13px] text-secondary-foreground max-md:h-11 pointer-coarse:h-11">
    {icon}
    <span className="min-w-0 truncate" title={title ?? name}>
      {name}
    </span>
    {detail && <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>}
    {action}
    <button
      type="button"
      aria-label={`Remove ${name}${detail ? `, ${detail}` : ""}`}
      onClick={(event) => {
        // The chip goes away with its button; keep focus in the composer.
        event.currentTarget.form?.querySelector("textarea")?.focus();
        onRemove();
      }}
      className="grid h-full w-8 shrink-0 place-items-center rounded-r-lg text-muted-foreground outline-hidden transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:w-11 pointer-coarse:w-11"
    >
      <XIcon className="size-4" aria-hidden />
    </button>
  </li>
);

/** The code selections and preview elements of a draft, and its images. */
export const ComposerChips = ({ draftKey, draft }: { draftKey: string; draft: ChatDraft }) => {
  const { files, add, remove } = usePromptInputAttachments();
  const { contexts, elements } = draft;
  const [markingId, setMarkingId] = useState<string | null>(null);
  const marking = files.find((file) => file.id === markingId);
  if (!files.length && !contexts.length && !elements.length) return null;

  return (
    <>
    <ul
      aria-label="Attached to this message"
      data-testid="composer-attachments"
      className="flex max-h-40 w-full flex-wrap gap-1.5 overflow-y-auto px-3 pt-3 max-md:max-h-52 pointer-coarse:max-h-52"
    >
      {files.map((file) => (
        <Chip
          key={file.id}
          icon={
            file.prepare ? (
              <Loader2Icon className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" aria-hidden />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- a local blob: URL
              <img src={file.url} alt={file.filename || "Attached image"} className="-ml-1 size-7 shrink-0 rounded-md object-cover max-md:size-9 pointer-coarse:size-9" />
            )
          }
          name={file.filename || "Image"}
          detail={file.prepare && "Preparing…"}
          action={
            !file.prepare && (
              <button
                type="button"
                aria-label={`Mark up ${file.filename || "Image"}`}
                title="Draw on this picture"
                onClick={() => setMarkingId(file.id)}
                className="grid h-full w-8 shrink-0 place-items-center text-muted-foreground outline-hidden transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:w-11 pointer-coarse:w-11"
              >
                <PencilIcon className="size-4" aria-hidden />
              </button>
            )
          }
          onRemove={() => remove(file.id)}
        />
      ))}
      {contexts.map(({ id, fileName, startLine, endLine }) => (
        <Chip
          key={id}
          icon={<FileTypeIcon fileName={fileName} autoAssign className="size-4 shrink-0" />}
          name={fileName}
          detail={startLine === endLine ? `line ${startLine}` : `lines ${startLine}–${endLine}`}
          onRemove={() =>
            updateChatDraft(draftKey, { contexts: contexts.filter((context) => context.id !== id) })
          }
        />
      ))}
      {/* The label is page content, so it only ever renders as escaped text (#227). */}
      {elements.map((element) => (
        <Chip
          key={element.key}
          icon={<SquareMousePointerIcon className="size-4 shrink-0 text-brand" aria-hidden />}
          name={elementLabel(element)}
          title={element.domPath}
          onRemove={() =>
            updateChatDraft(draftKey, { elements: elements.filter(({ key }) => key !== element.key) })
          }
        />
      ))}
    </ul>
    {marking && (
      <PictureMarkup
        url={marking.url}
        name={marking.filename || "Image"}
        type={marking.mediaType}
        firstNumber={nextNoteNumber(draft.text)}
        onClose={() => setMarkingId(null)}
        onDone={(picture, notes) => {
          setMarkingId(null);
          remove(marking.id);
          add([picture]);
          appendChatDraftText(draftKey, notes);
        }}
      />
    )}
    </>
  );
};

/**
 * Images live only in this page, so the draft saves their number: after a reload
 * or on the way back from another conversation, the composer says they are gone.
 * `isSameDraft` is false when the user moved to another conversation, whose
 * message must not get these images.
 */
export const useDraftImageCount = (draftKey: string, isSameDraft: (previous: string) => boolean) => {
  const { files, clear } = usePromptInputAttachments();
  const count = files.length;
  const seen = useRef({ draftKey, count: 0 });
  useEffect(() => {
    const last = seen.current;
    const left = last.draftKey !== draftKey && !isSameDraft(last.draftKey);
    seen.current = { draftKey, count: left ? 0 : count };
    if (left) {
      if (last.count > 0) toast.info("Attached images stay with the conversation you left.");
      clear();
    } else if (count !== last.count) updateChatDraft(draftKey, { imageCount: count });
    // Only a new image or another draft matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, count]);
  return count;
};

/** A line above the text about the images: gone after a reload, or unreadable by the model. */
export const ComposerImageNotes = ({
  draftKey,
  lostImages,
  acceptsImages,
  visionSwitch,
  onSwitchModel,
}: {
  draftKey: string;
  /** Images the saved draft had, when none are attached now. */
  lostImages: number;
  acceptsImages: boolean;
  /**
   * A one-click switch to a model that reads images (#562). It only changes the
   * picked model and keeps the draft and images for the user to send.
   */
  visionSwitch?: VisionSwitch;
  onSwitchModel: (choice: AgentModelChoice) => void;
}) => {
  const { files } = usePromptInputAttachments();
  const billingId = useId();

  if (files.length === 0) {
    if (lostImages === 0) return null;
    return (
      <div role="status" className="flex w-full items-center gap-2 pt-2 pl-3.5 pr-1.5 text-[13px] text-muted-foreground">
        <ImageOffIcon className="size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          {lostImages === 1
            ? "The image wasn't kept with this draft. Attach it again to send it."
            : `The ${lostImages} images weren't kept with this draft. Attach them again to send them.`}
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="max-md:h-11 pointer-coarse:h-11"
          onClick={() => updateChatDraft(draftKey, { imageCount: 0 })}
        >
          OK
        </Button>
      </div>
    );
  }

  return (
    <>
      {!acceptsImages && (
        <div
          role="alert"
          className="flex w-full flex-wrap items-center gap-x-2 gap-y-1.5 px-3.5 pt-2.5 text-[13px] text-destructive"
        >
          {visionSwitch ? (
            <>
              This model can&apos;t read images.
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="text-foreground max-md:h-11 pointer-coarse:h-11"
                aria-describedby={billingId}
                onClick={() => onSwitchModel(visionSwitch.choice)}
              >
                Switch to {visionSwitch.name}
              </Button>
              <span id={billingId} className="text-muted-foreground">
                {visionSwitch.billing}
              </span>
            </>
          ) : (
            "No model you can pick reads images. Remove the images to send."
          )}
        </div>
      )}
    </>
  );
};
