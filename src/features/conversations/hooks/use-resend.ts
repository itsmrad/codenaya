import {
  useAiProviderKeys,
  usePlatformModelsOrCatalog,
} from "@/features/ai-providers/hooks/use-ai-providers";
import { AUTO_MODEL_ID } from "@/features/ai-providers/auto-route";
import { modelIdsFor } from "@/features/ai-providers/registry";

import { type AgentModelChoice, nextTier } from "../agent-models";
import { type MessageMode, SWARM_MODE } from "../plan-mode";
import { CONTINUE_MESSAGE, progressOfReply } from "../run-progress";
import type { ChatMessage } from "./use-conversations";
import { useStartCredits } from "./use-start-credits";

export interface RunCredits {
  back: boolean;
  resetsAt?: number;
}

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
  const { usage, neededFor } = useStartCredits();

  /** `forgotten`: the agent no longer knows what it would continue, so the request before that. */
  const promptOf = (reply: ChatMessage, forgotten = false) =>
    messages?.slice(0, messages.indexOf(reply))
      .findLast((m) => m.role === "user" && !(forgotten && m.content === CONTINUE_MESSAGE));

  /** Resends the prompt a reply answered, as-is, leaving the composer draft and contexts alone. */
  const resend = async (reply: ChatMessage, model?: AgentModelChoice, forgotten?: boolean) => {
    const prompt = promptOf(reply, forgotten);
    return prompt ? await resendPrompt(prompt, reply.mode, model) : false;
  };

  /**
   * The model a reply's run had, for a "Continue" on Auto, which goes by the words:
   * these say nothing about the work. Undefined leaves it to the picker.
   */
  const keptModel = (reply: Pick<ChatMessage, "runModel">): AgentModelChoice | undefined => {
    const { modelId, keyId } = reply.runModel ?? {};
    const keep =
      agentModel.modelId === AUTO_MODEL_ID &&
      !keyId &&
      platform.models.some((m) => m.id === modelId) &&
      // With too little left for it, Auto may still find a cheaper one.
      (!usage || usage.left >= neededFor(modelId));
    return keep && modelId ? { modelId } : undefined;
  };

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

  /** For a run that ended without credits: whether it can go on now, and otherwise when credits come back by themselves. */
  const creditsFor = (reply: ChatMessage): RunCredits => {
    // Runs on the user's own key use none.
    if (agentModel.keyId) return { back: true };
    if (!usage || usage.blocked) return { back: false };
    const { left, period, dayResetsAt, monthResetsAt } = usage;
    const swarm = reply.mode === SWARM_MODE && !progressOfReply(reply);
    return {
      back: left >= neededFor(agentModel.modelId, swarm),
      resetsAt: period === "today" ? dayResetsAt : period === "this month" ? monthResetsAt : undefined,
    };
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

  return { onRetry: (reply: ChatMessage, forgotten?: boolean) => resend(reply, undefined, forgotten), onContinue, keptModel, creditsFor, stuckRetry };
};
