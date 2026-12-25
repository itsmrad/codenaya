"use client";

import { useRouter } from "next/navigation";

import { SIGN_IN_URL } from "@/features/auth/constants";
import type { ProjectFramework } from "@/features/projects/utils/project-framework";
import type { ComposerMode } from "@/features/conversations/components/plan-mode-toggle";
import type { DesignKitName } from "@/features/conversations/design-kits";
import { PromptComposer } from "@/features/projects/components/prompt-composer";
import { useLinkedPrompt } from "@/features/projects/hooks/use-linked-prompt";
import { takePendingLinkedPrompt } from "@/features/projects/utils/linked-prompt";
import { savePendingPrompt } from "@/features/projects/utils/pending-prompt";
import { HideOnError } from "./community-strip";
import { LandingModelPicker } from "./landing-model-picker";

/**
 * The dashboard's prompt box for signed-out visitors: the prompt is kept
 * across the login screen and the dashboard creates its project afterwards,
 * with the picked model, mode and style. The dashboard's model chip and Enhance need an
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

  const handleSubmit = async (prompt: string, mode: ComposerMode, framework?: ProjectFramework, designKit?: DesignKitName) => {
    // Started here, so the dashboard must not fill it in as well.
    takePendingLinkedPrompt();
    savePendingPrompt(prompt, mode === "build" ? undefined : mode, framework, designKit);
    router.push(SIGN_IN_URL);
    return true;
  };

  return (
    <PromptComposer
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
