"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import type { PromptInputFile } from "@/components/ai-elements/prompt-input";
import { SIGN_IN_URL } from "@/features/auth/constants";
import type { ProjectFramework } from "@/features/projects/utils/project-framework";
import type { ComposerMode } from "@/features/conversations/components/plan-mode-toggle";
import type { DesignKitName } from "@/features/conversations/design-kits";
import { START_DRAFT_KEY, storedChatDraftKeys } from "@/features/conversations/store/clear-chat-drafts";
import { PromptComposer } from "@/features/projects/components/prompt-composer";
import { useLinkedPrompt } from "@/features/projects/hooks/use-linked-prompt";
import { takePendingLinkedPrompt } from "@/features/projects/utils/linked-prompt";
import { savePendingImport } from "@/features/projects/utils/pending-import";
import { clearPendingPrompt, savePendingPrompt } from "@/features/projects/utils/pending-prompt";
import { HideOnError } from "./community-strip";
import { LandingAddButton } from "./landing-add-button";
import { LandingModelPicker } from "./landing-model-picker";

const LandingPictures = dynamic(() => import("./landing-pictures").then((mod) => mod.LandingPictures), { ssr: false });

// Loaded when there is a picture, now or from before: most visitors have none.
const pictureStore = () => import("@/features/conversations/store/draft-images");
const hasKeptPictures = () => storedChatDraftKeys().includes(START_DRAFT_KEY);

/** Keeps the pictures for after sign-in, in place of any from before. False when this browser can't. */
const keepPictures = async (files: File[]) => {
  if (!files.length && !hasKeptPictures()) return true;
  try {
    return await (await pictureStore()).keepDraftImages(START_DRAFT_KEY, files);
  } catch {
    return !files.length;
  }
};

/**
 * The dashboard's prompt box for signed-out visitors: the prompt is kept
 * across the login screen and the dashboard creates its project afterwards,
 * with the picked model, mode, style and pictures. The dashboard's model chip and Enhance need an
 * account, so this box has its own signed-out model picker instead.
 */
export const LandingPromptComposer = ({
  className,
  placeholder,
  restrictFree,
}: {
  className?: string;
  placeholder?: string;
  /** The server's billing switch: the model picker then marks what Free can't run. */
  restrictFree?: boolean;
}) => {
  const router = useRouter();
  const [linkedPrompt] = useLinkedPrompt(false);
  const [pictures, setPictures] = useState<PromptInputFile[]>([]);

  // A visitor who never signed in: loading them deletes those past their hour.
  useEffect(() => {
    if (hasKeptPictures()) pictureStore().then((store) => store.loadDraftImages(START_DRAFT_KEY), () => {});
  }, []);

  const handleSubmit = async (prompt: string, mode: ComposerMode, framework?: ProjectFramework, designKit?: DesignKitName) => {
    if (!(await keepPictures(pictures.flatMap(({ file }) => file ?? [])))) {
      toast.error("This browser can't keep your picture while you sign in. Remove it to go on, then attach it on your dashboard.");
      return false;
    }
    // Started here, so the dashboard must not fill it in as well.
    takePendingLinkedPrompt();
    savePendingPrompt(prompt, mode === "build" ? undefined : mode, framework, designKit);
    router.push(SIGN_IN_URL);
    return true;
  };

  const importFromGithub = () => {
    // Only what was chosen last: no project from an earlier prompt as well.
    clearPendingPrompt();
    void keepPictures([]);
    savePendingImport("");
    router.push(SIGN_IN_URL);
  };

  return (
    <PromptComposer
      pictures={{
        fileState: [pictures, setPictures],
        button: <LandingAddButton onImport={importFromGithub} />,
        render: () => pictures.length > 0 && <LandingPictures />,
      }}
      key={linkedPrompt}
      initialPrompt={linkedPrompt}
      onSubmit={handleSubmit}
      showModelSelect={false}
      signedIn={false}
      tools={
        <HideOnError>
          <LandingModelPicker restrictFree={restrictFree} />
        </HideOnError>
      }
      placeholder={placeholder}
      className={className}
    />
  );
};
