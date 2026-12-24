import { ApprovalPrompt } from "@/features/integrations/components/approval-prompt";
import { FreeLimitsNote } from "@/features/billing/components/free-limits-note";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { AgentModelChoice } from "../agent-models";
import { ChatWaits } from "./chat-waits";
import { LowCreditsNotice } from "./low-credits-notice";
import type { ComposerMode } from "./plan-mode-toggle";

interface ChatNoticesProps {
  projectId: Id<"projects">;
  /** The open chat, for a notice that belongs to one; null for a new chat. */
  conversationId: Id<"conversations"> | null;
  model: AgentModelChoice;
  mode: ComposerMode;
  /** The run in progress is a swarm that has its credits. */
  continuingSwarm: boolean;
}

/** What the user must know or answer, above the composer. */
export const ChatNotices = ({ projectId, conversationId, model, mode, continuingSwarm }: ChatNoticesProps) => (
  <>
    {conversationId && <ChatWaits conversationId={conversationId} />}
    {/* Sits directly above the composer rather than inside the
        transcript: the agent is blocked waiting on this answer, and the
        message list can be scrolled away from the bottom, which would
        hide the prompt exactly when it matters. */}
    <ApprovalPrompt projectId={projectId} />
    {/* Runs on the user's own key don't use credits. */}
    {(!model.keyId || continuingSwarm) && (
      <LowCreditsNotice modelId={model.modelId} swarmMode={mode === "swarm"} continuingSwarm={continuingSwarm} />
    )}
    <FreeLimitsNote />
  </>
);
