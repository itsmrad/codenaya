"use client";

import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useBillingOn } from "@/features/billing/components/plan-limits";
import { rememberProjectForBilling } from "@/features/billing/return-to-project";

import { type EndingAction, withoutBilling } from "../ending-card";
import { useChatSendBlock, useQueueChatMessage } from "../hooks/use-queue-chat-message";

export { endingCard } from "../ending-card";

interface RunEndingCardProps {
  projectId: string;
  text: string;
  /** What the run got done before it ended. */
  done?: string;
  action: EndingAction;
  /** Sends the request again; false when it was not sent. */
  onRetry: () => Promise<boolean>;
  onContinue?: () => Promise<boolean>;
  continueDisabled?: boolean;
  onPickModel?: () => void;
}

/** Under the last reply: why its run ended before it was done, and the one thing to do about it. */
export const RunEndingCard = ({
  projectId,
  text,
  done,
  action: wanted,
  onRetry,
  onContinue,
  continueDisabled = false,
  onPickModel,
}: RunEndingCardProps) => {
  const billingOn = useBillingOn();
  const queueChatMessage = useQueueChatMessage();
  const sendBlock = useChatSendBlock(projectId);
  // Stays on: a new reply takes the card away, and until it shows a click would send a second time.
  const [sent, setSent] = useState(false);
  const action = billingOn ? wanted : withoutBilling(wanted);

  const run = async () => {
    if (action.kind === "send") queueChatMessage({ projectId, text: action.message, onSent: () => setSent(true) });
    else if (action.kind === "model") onPickModel?.();
    else if (action.kind === "retry" && (await onRetry())) setSent(true);
    else if (action.kind === "continue" && (await onContinue?.())) setSent(true);
  };

  return (
    <div
      role="group"
      aria-label="How this run ended"
      className="flex flex-col items-start gap-3 rounded-xl border border-border bg-muted/40 p-4"
    >
      <p className="text-sm [overflow-wrap:anywhere]">{text}</p>
      {done && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{done}</p>}
      {action.kind === "link" ? (
        <Button asChild size="sm" className="max-md:h-11 pointer-coarse:h-11">
          {action.href.startsWith("https://") ? (
            <a href={action.href} target="_blank" rel="noopener noreferrer">{action.label}</a>
          ) : (
            <Link href={action.href} onClick={() => "billing" in action && rememberProjectForBilling(projectId)}>{action.label}</Link>
          )}
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          className="max-md:h-11 pointer-coarse:h-11"
          disabled={
            action.kind !== "model" && (sent || sendBlock !== null || (action.kind === "continue" && continueDisabled))
          }
          onClick={() => void run()}
        >
          {action.label}
        </Button>
      )}
    </div>
  );
};
