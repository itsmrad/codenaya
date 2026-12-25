import { useCallback } from "react";
import { useMutation } from "convex/react";

import { ComposerChips, ComposerImageNotes } from "@/features/conversations/components/composer-attachments";
import { useAgentModel } from "@/features/conversations/hooks/use-agent-model";
import { uploadImage } from "@/features/conversations/hooks/use-chat-images";
import { useImageSupport } from "@/features/conversations/hooks/use-image-support";
import { useChatDraft } from "@/features/conversations/store/chat-drafts";
import { START_DRAFT_KEY } from "@/features/conversations/store/clear-chat-drafts";
import { dropDraftImages, loadDraftImages, useDraftImages } from "@/features/conversations/store/draft-images";

import { api } from "../../../../convex/_generated/api";
import type { PromptPictures } from "../components/prompt-composer";

/** For the signed-in "describe what to build" boxes. */
export const useStartPictures = (): PromptPictures => {
  const draft = useChatDraft(START_DRAFT_KEY);
  const { files, setFiles, lost, loading } = useDraftImages(START_DRAFT_KEY);
  const [agentModel, setAgentModel] = useAgentModel();
  const { acceptsImages, visionSwitch } = useImageSupport(agentModel);

  return {
    fileState: [files, setFiles],
    blocked: loading || (files.length > 0 && !acceptsImages),
    render: (focusBox) => (
      <>
        <ComposerChips draftKey={START_DRAFT_KEY} draft={draft} markUp={false} />
        <ComposerImageNotes
          draftKey={START_DRAFT_KEY}
          lostImages={lost}
          acceptsImages={acceptsImages}
          visionSwitch={visionSwitch}
          onSwitchModel={(choice) => {
            setAgentModel(choice);
            // The switch button unmounts; keep focus in the box.
            focusBox();
          }}
        />
      </>
    ),
  };
};

/** Whether that box holds a picture: it shows how the app should look. */
export const hasStartPictures = async () => (await loadDraftImages(START_DRAFT_KEY)).files.length > 0;

/** Uploads those pictures for the project about to be created; `sent` then takes them out of the box. */
export const useUploadStartPictures = () => {
  const generateUploadUrl = useMutation(api.chatImages.generateStartUploadUrl);

  return useCallback(async () => {
    const { files, lost } = await loadDraftImages(START_DRAFT_KEY);
    // Never without a picture the prompt may be about: the box says which are gone, and the user goes on from there.
    if (lost) throw new Error("Pictures lost");
    const images = await Promise.all(files.map((file) => uploadImage(file, generateUploadUrl())));
    return { images, sent: () => dropDraftImages(START_DRAFT_KEY, files) };
  }, [generateUploadUrl]);
};
