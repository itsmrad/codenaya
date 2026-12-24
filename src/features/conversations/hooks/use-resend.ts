import {
  useAiProviderKeys,
  usePlatformModelsOrCatalog,
} from "@/features/ai-providers/hooks/use-ai-providers";
import { modelIdsFor } from "@/features/ai-providers/registry";

import { type AgentModelChoice, nextTier } from "../agent-models";
import type { MessageMode } from "../plan-mode";
import type { ChatMessage } from "./use-conversations";

interface ResendOptions {
  messages: ChatMessage[] | undefined;
  /** Sends the prompt again, unless another send is going: the panel holds that lock for every send. False when it was not sent. */
  resendPrompt: (prompt: ChatMessage, mode?: MessageMode, model?: AgentModelChoice) => Promise<boolean>;
  onModelChange: (model: AgentModelChoice) => void;
}

/** A reply's own ways to run its prompt again: Retry, and a stuck run's retry. */
export const useResend = ({ messages, resendPrompt, onModelChange }: ResendOptions) => {
  const modelKeys = useAiProviderKeys();
  const platform = usePlatformModelsOrCatalog();

  /** Resends the prompt a reply answered, as-is, leaving the composer draft and contexts alone. */
  const resend = async (reply: ChatMessage, model?: AgentModelChoice) => {
    const prompt = messages
      ?.slice(0, messages.indexOf(reply))
      .findLast((m) => m.role === "user");
    return prompt ? await resendPrompt(prompt, reply.mode, model) : false;
  };

  /**
   * A stuck run's retry (#306): one tier up, on the run's key or the platform,
   * whichever served it, and only when that one offers the model.
   */
  const stuckRetry = (message: ChatMessage) => {
    const runModel = message.runModel;
    const next = runModel && nextTier(runModel.modelId);
    if (!next) return undefined;
    const key = runModel.keyId && modelKeys?.find((k) => k._id === runModel.keyId);
    const offered = runModel.keyId
      ? Boolean(key && modelIdsFor(key).includes(next.id))
      : platform.models.some((m) => m.id === next.id);
    if (!offered) return undefined;
    const choice = { ...(runModel.keyId ? { keyId: runModel.keyId } : {}), modelId: next.id };
    return {
      ...next,
      onRetry: () => {
        onModelChange(choice);
        void resend(message, choice);
      },
    };
  };

  return { onRetry: (reply: ChatMessage) => resend(reply), stuckRetry };
};
