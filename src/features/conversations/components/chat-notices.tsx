import dynamic from "next/dynamic";

import { PlanUsageNote } from "@/features/ai-providers/components/plan-usage-note";
import { ApprovalPrompt } from "@/features/integrations/components/approval-prompt";
import { FreeLimitsNote } from "@/features/billing/components/free-limits-note";
import { useWaitingQuestions } from "@/features/integrations/hooks/use-run-questions";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { AgentModelChoice } from "../agent-models";
import { ChatWaits } from "./chat-waits";
import { ChatMemory } from "./chat-memory";
import { LowCreditsNotice } from "./low-credits-notice";
import type { ComposerMode } from "./plan-mode-toggle";

// Loaded with the first question, so a page without one doesn't pay for it.
const QuestionPrompt = dynamic(() => import("./question-prompt").then((mod) => mod.QuestionPrompt), { ssr: false });

/** What a run in this project waits for: approvals and questions, whichever chat or helper is open. */
export const RunPrompts = ({ projectId }: { projectId: Id<"projects"> }) => {
  const isAsked = useWaitingQuestions().some((question) => question.projectId === projectId);
  return (
    <>
      <ApprovalPrompt projectId={projectId} />
      {isAsked && <QuestionPrompt projectId={projectId} />}
    </>
  );
};

interface ChatNoticesProps {
  projectId: Id<"projects">;
  /** The open chat, for a notice that belongs to one; null for a new chat. */
  conversationId: Id<"conversations"> | null;
  model: AgentModelChoice;
  mode: ComposerMode;
  /** The run in progress is a swarm that has its credits. */
  continuingSwarm: boolean;
  /** A helper's window covers the chat, and shows what a run waits for itself. */
  covered: boolean;
}

/** What the user must know or answer, above the composer. */
export const ChatNotices = ({ projectId, conversationId, model, mode, continuingSwarm, covered }: ChatNoticesProps) => (
  <>
    {conversationId && <ChatWaits conversationId={conversationId} />}
    {/* Sits directly above the composer rather than inside the
        transcript: the agent is blocked waiting on this answer, and the
        message list can be scrolled away from the bottom, which would
        hide the prompt exactly when it matters. */}
    {!covered && <RunPrompts projectId={projectId} />}
    {/* Runs on the user's own key don't use credits. */}
    {(!model.keyId || continuingSwarm) && (
      <LowCreditsNotice modelId={model.modelId} swarmMode={mode === "swarm"} continuingSwarm={continuingSwarm} />
    )}
    <PlanUsageNote keyId={model.keyId} />
    <FreeLimitsNote />
    {conversationId && <ChatMemory conversationId={conversationId} />}
  </>
);
