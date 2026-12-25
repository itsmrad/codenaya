"use client";

import { useCallback, useRef, useState } from "react";
import ky, { HTTPError } from "ky";
import { toast } from "sonner";
import { useRouter } from "next/navigation";

import { Id } from "../../../../convex/_generated/dataModel";
import { detectCredential, FIRST_PROMPT_KEY_REFUSAL } from "@/features/integrations/credential-guard";
import { useAgentModel } from "@/features/conversations/hooks/use-agent-model";
import type { AgentModelChoice } from "@/features/conversations/agent-models";
import type { ComposerMode } from "@/features/conversations/components/plan-mode-toggle";
import type { DesignKitName } from "@/features/conversations/design-kits";
import { askSetupQuestions, forgetSetup, type SetupChoices } from "@/features/conversations/components/setup-questions-dialog";
import {
  setupQuestionsFor,
  withSetupAnswers,
  withSetupDecisions,
} from "@/features/conversations/setup-questions";
import { type StarterTemplateId, getStarterTemplate } from "@/features/templates/templates";
import { isSendRefusal } from "@/features/conversations/send-refusal";
import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limit";
import { SERVER_ROUTE_TIMEOUT_MS } from "@/lib/request-timeouts";

import type { ProjectFramework } from "../utils/project-framework";
import { clearPendingPrompt } from "../utils/pending-prompt";
import { getProjectGeneration, isCurrentProjectGeneration } from "../utils/project-handoff";
import { useUpdateProjectInstructions } from "./use-projects";
import { useUploadStartPictures } from "./use-start-pictures";

/** The create-with-prompt body; build omits the mode, as the chat composer does. */
export const createWithPromptBody = (
  prompt: string,
  model: AgentModelChoice,
  templateId?: StarterTemplateId,
  fromLanding?: boolean,
  mode?: ComposerMode,
  framework?: ProjectFramework,
  designKit?: DesignKitName,
  images: Id<"_storage">[] = [],
  styleWorld?: SetupChoices["styleWorld"],
) => ({
  prompt,
  model,
  templateId,
  fromLanding,
  ...(framework ? { framework } : {}),
  ...(mode && mode !== "build" ? { mode } : {}),
  ...(designKit ? { designKit } : {}),
  ...(styleWorld ? { styleWorld } : {}),
  ...(images.length ? { images } : {}),
});

// Creating it again would make a second project and pay for a second run, so the user looks first.
const UNKNOWN_CREATION = "We didn't hear back, so your project may already be there. Check your projects before you create it again.";

/** What to do after an answer that names no fix of its own. */
const creationFailure = ({ status, headers }: Response, promptRefused: boolean) => {
  if (status === 504) return UNKNOWN_CREATION;
  if (status === 429) {
    return `You've created a lot of projects in a short time. Try again in ${Number(headers.get("Retry-After")) || 60} seconds.`;
  }
  if (status === 401) return "You're signed out. Sign in again, then create the project.";
  if (status === 400 && promptRefused) {
    return `This prompt is too long. Keep it under ${MAX_PROMPT_LENGTH.toLocaleString("en-US")} characters.`;
  }
  return "Unable to create project";
};

/**
 * Creates a project from a prompt (which also starts the agent on it) and
 * opens it in the IDE, using the agent model picked in the composer or chat.
 * A `templateId` seeds the project with that starter template's files first;
 * `fromLanding` marks a prompt typed on the landing page before sign-up;
 * `mode` starts the first run in Ask / Plan or Swarm mode;
 * `framework` overrides prompt detection when picked in the new-project composer;
 * `designKit` is the look picked in the style gallery.
 * `planFirst` opens the plan of its pages before that run (#351), which then builds.
 * The pictures in the box go with it; a template leaves them there.
 * `createProject` resolves to true once it navigates, so callers can clear
 * their input or close a dialog.
 */
export const useCreateProjectFromPrompt = () => {
  const router = useRouter();
  const submitting = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [agentModel] = useAgentModel();
  const updateInstructions = useUpdateProjectInstructions();
  const uploadPictures = useUploadStartPictures();

  const createProject = useCallback(
    async (
      prompt: string,
      templateId?: StarterTemplateId,
      fromLanding?: boolean,
      mode?: ComposerMode,
      framework?: ProjectFramework,
      designKit?: DesignKitName,
      planFirst?: boolean,
    ): Promise<boolean> => {
      if (submitting.current) return false;
      // After a user change this call belongs to the previous user: it must not navigate, toast or clear drafts.
      const generation = getProjectGeneration();
      const stale = () => !isCurrentProjectGeneration(generation);
      const toastError = (message: string) => {
        if (!stale()) toast.error(message);
      };
      const text = prompt.trim();
      if (!text) return false;

      // A landing draft with a credential can never be created as written: drop it so Retry isn't offered.
      if (detectCredential(text).detected) {
        if (fromLanding) clearPendingPrompt();
        toast.error(FIRST_PROMPT_KEY_REFUSAL);
        return false;
      }

      submitting.current = true;
      let sentPictures: (() => void) | undefined;
      setIsSubmitting(true);
      try {
        // Lock before setup questions too: state alone cannot block same-tick calls.
        // A first prompt that leaves something open gets the setup questions
        // first (#344); a template already made those choices.
        // With the plan first they are not shown, so nothing may be picked for the user either.
        const questions = templateId || planFirst ? [] : setupQuestionsFor(text, Boolean(designKit));
        const choices = questions.length || planFirst
          ? await askSetupQuestions({ questions, prompt: text, designKit, plan: planFirst, owner: generation })
          : null;
        if (choices === undefined) return false;
        const answers = choices?.answers ?? null;
        // The plan is checked already, so what follows it is a build.
        const runMode = mode === "plan" && (planFirst || choices?.message) ? "build" : mode;

        const pictures = templateId ? undefined : await uploadPictures().catch(() => null);
        if (pictures === null) {
          toastError("Your pictures couldn't be sent. Check them in the box and try again.");
          return false;
        }

        sentPictures = pictures?.sent;

        const { projectId } = await ky
          .post("/api/projects/create-with-prompt", {
            json: createWithPromptBody(
              choices?.message ?? withSetupAnswers(text, answers),
              agentModel,
              templateId,
              fromLanding,
              runMode,
              framework,
              choices?.message ? choices.designKit : designKit,
              pictures?.images,
              choices?.styleWorld,
            ),
            timeout: SERVER_ROUTE_TIMEOUT_MS,
          })
          .json<{ projectId: Id<"projects"> }>();
        if (!stale()) forgetSetup();

        // Kept for every later run; the first prompt has them either way.
        const instructions = withSetupDecisions(undefined, answers);
        if (instructions) {
          updateInstructions({ id: projectId, instructions }).catch((error) =>
            console.warn("[setup-questions] couldn't save the decisions", error),
          );
        }

        if (stale()) return false;
        sentPictures?.();
        toast.success("Project created");
        // A finished app (#362) opens on itself, which also starts its preview, not on an empty editor.
        const finished = templateId && getStarterTemplate(templateId)?.instant;
        router.push(`/projects/${projectId}${finished ? "?view=preview" : ""}`);
        return true;
      } catch (error) {
        if (error instanceof HTTPError) {
          const body = await error.response
            .json<{ code?: string; error?: string; projectId?: Id<"projects">; details?: { prompt?: string[] } }>()
            .catch(() => ({ code: undefined, error: undefined, projectId: undefined, details: undefined }));
          // The project was created but its agent run could not start: open it
          // anyway, where the failed reply offers a retry.
          if (body.code === "dispatch_failed" && body.projectId) {
            if (stale()) return false;
            forgetSetup();
            sentPictures?.();
            toast.error("Project created, but the agent couldn't start. Retry from the chat.");
            router.push(`/projects/${body.projectId}`);
            return true;
          }
          if (body.code === "credential_detected") {
            if (stale()) return false;
            if (fromLanding) clearPendingPrompt();
            toast.error(body.error ?? FIRST_PROMPT_KEY_REFUSAL);
            return false;
          }
          // Nothing was created.
          if (isSendRefusal(body.code) && body.error) {
            toastError(body.error);
            return false;
          }
          toastError(creationFailure(error.response, body.details?.prompt !== undefined));
          return false;
        }
        toastError(UNKNOWN_CREATION);
        return false;
      } finally {
        submitting.current = false;
        setIsSubmitting(false);
      }
    },
    [router, agentModel, updateInstructions, uploadPictures],
  );

  return { createProject, isSubmitting };
};
