import { useState } from "react";
import dynamic from "next/dynamic";
import { PencilIcon } from "lucide-react";

import { type PromptInputFile, usePromptInputAttachments } from "@/components/ai-elements/prompt-input";

import { appendChatDraftText, readChatDraft } from "../store/chat-drafts";

const PictureMarkup = dynamic(() => import("./picture-markup").then((mod) => mod.PictureMarkup), { ssr: false });

/** On a picture's chip: opens it to be marked. The marked picture takes its place, and the notes go below the text. */
export const MarkUpButton = ({ file, draftKey }: { file: PromptInputFile; draftKey: string }) => {
  const { add, remove } = usePromptInputAttachments();
  const [open, setOpen] = useState(false);
  const name = file.filename || "Image";

  return (
    <>
      <button
        type="button"
        aria-label={`Mark up ${name}`}
        title="Draw on this picture"
        onClick={() => setOpen(true)}
        className="grid h-full w-8 shrink-0 place-items-center text-muted-foreground outline-hidden transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:w-11 pointer-coarse:w-11"
      >
        <PencilIcon className="size-4" aria-hidden />
      </button>
      {open && (
        <PictureMarkup
          url={file.url}
          name={name}
          type={file.mediaType}
          messageText={readChatDraft(draftKey).text}
          onClose={() => setOpen(false)}
          onDone={(picture, notes) => {
            // Removed first, so it also fits when the message has the most pictures.
            remove(file.id);
            add([picture]);
            appendChatDraftText(draftKey, notes);
          }}
        />
      )}
    </>
  );
};
