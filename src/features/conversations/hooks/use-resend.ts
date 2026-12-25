import {
  useAiProviderKeys,
  usePlatformModelsOrCatalog,
} from "@/features/ai-providers/hooks/use-ai-providers";

import type { AgentModelChoice } from "../agent-models";
import { creditsFor, keptModel as keptModelOf, stuckStepUp } from "../ending-card";
import { type MessageMode, SWARM_MODE } from "../plan-mode";
import { CONTINUE_MESSAGE } from "../run-progress";
import type { ChatMessage } from "./use-conversations";
import { useStartCredits } from "./use-start-credits";

export type { RunCredits } from "../ending-card";

interface ResendOptions {
  messages: ChatMessage[] | undefined;
  /** What the model picker shows. */
  agentModel: AgentModelChoice;
  /** Sends the prompt again, unless another send is going: the panel holds that lock for every send. False when it was not sent. */
  resendPrompt: (prompt: ChatMessage, mode?: MessageMode, model?: AgentModelChoice) => Promise<boolean>;
  onModelChange: (model: AgentModelChoice) => void;
}

/** A reply's own ways to go on: Retry, Continue, and a stuck run's retry. */
export const useResend = ({ messages, agentModel, resendPrompt, onModelChange }: ResendOptions) => {
  const modelKeys = useAiProviderKeys();
  const platform = usePlatformModelsOrCatalog();
  const { usage } = useStartCredits();

  /** `forgotten`: the agent no longer knows what it would continue, so the request before that. */
  const promptOf = (reply: ChatMessage, forgotten = false) =>
    messages?.slice(0, messages.indexOf(reply))
      .findLast((m) => m.role === "user" && !(forgotten && m.content === CONTINUE_MESSAGE));

  /** Resends the prompt a reply answered, as-is, leaving the composer draft and contexts alone. */
  const resend = async (reply: ChatMessage, model?: AgentModelChoice, forgotten?: boolean) => {
    const prompt = promptOf(reply, forgotten);
    return prompt ? await resendPrompt(prompt, reply.mode, model) : false;
  };

  const keptModel = (reply: Pick<ChatMessage, "runModel">) => keptModelOf(reply, agentModel, usage, platform);

  /**
   * Starts a new run that goes on where a reply's run ended: the history tells it
   * what is done. The request's pictures and elements go along again, and a swarm
   * goes on as a normal build.
   */
  const onContinue = async (reply: ChatMessage) => {
    const prompt = promptOf(reply);
    if (!prompt) return false;
    return await resendPrompt(
      { ...prompt, content: CONTINUE_MESSAGE },
      reply.mode === SWARM_MODE ? undefined : reply.mode,
      keptModel(reply),
    );
  };

  /** A stuck run's retry (#306). */
  const stuckRetry = (message: ChatMessage, forgotten: boolean) => {
    const next = stuckStepUp(message.runModel, modelKeys, platform);
    if (!next) return undefined;
    const { choice, ...tier } = next;
    return {
      ...tier,
      onRetry: () => {
        onModelChange(choice);
        void resend(message, choice, forgotten);
      },
    };
  };

  return { onRetry: (reply: ChatMessage, forgotten?: boolean) => resend(reply, undefined, forgotten), onContinue, keptModel, creditsFor: (reply: ChatMessage) => creditsFor(reply, agentModel, usage, platform), stuckRetry };
};
