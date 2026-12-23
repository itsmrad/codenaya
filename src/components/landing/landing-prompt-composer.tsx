"use client";

import { useRouter } from "next/navigation";

import { SIGN_IN_URL } from "@/features/auth/constants";
import type { ProjectFramework } from "@/features/projects/utils/project-framework";
import type { ComposerMode } from "@/features/conversations/components/plan-mode-toggle";
import { PromptComposer } from "@/features/projects/components/prompt-composer";
import { savePendingPrompt } from "@/features/projects/utils/pending-prompt";
import { HideOnError } from "./community-strip";
import { LandingModelPicker } from "./landing-model-picker";

/**
 * The dashboard's prompt box for signed-out visitors: the prompt is kept
 * across the login screen and the dashboard creates its project afterwards,
 * with the picked model and mode. The dashboard's model chip and Enhance need an
 * account, so this box has its own signed-out model picker instead.
 */
export const LandingPromptComposer = ({
  className,
  placeholder,
  onSubmitted,
}: {
  className?: string;
  placeholder?: string;
  /** Runs after the redirect to sign-in has started. */
  onSubmitted?: (prompt: string, mode: ComposerMode) => void;
}) => {
  const router = useRouter();

  const handleSubmit = async (prompt: string, mode: ComposerMode, framework?: ProjectFramework) => {
    savePendingPrompt(prompt, mode === "build" ? undefined : mode, framework);
    router.push(SIGN_IN_URL);
    onSubmitted?.(prompt, mode);
    return true;
  };

  return (
    <PromptComposer
      onSubmit={handleSubmit}
      showModelSelect={false}
      showEnhance={false}
      tools={
        <HideOnError>
          <LandingModelPicker />
        </HideOnError>
      }
      placeholder={placeholder}
      className={className}
    />
  );
};
