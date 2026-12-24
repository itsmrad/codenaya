"use client";

import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useBillingOn } from "@/features/billing/components/plan-limits";
import { rememberProjectForBilling } from "@/features/billing/return-to-project";
import { formatResetTime } from "@/features/billing/usage";
import { AI_PROVIDERS_SETTINGS_URL, BILLING_SETTINGS_URL } from "@/features/settings/nav";

import type { Doc } from "../../../../convex/_generated/dataModel";
import { AGENT_FAILURE_MESSAGE, BUILD_NOT_BUILT_NOTE, OUT_OF_CREDITS_REPLY } from "../failed-run-reply";
import { useChatSendBlock, useQueueChatMessage } from "../hooks/use-queue-chat-message";
import type { RunCredits } from "../hooks/use-resend";
import { type RunEnding, endingOf } from "../run-ending";
import { progressOfReply, progressSummary } from "../run-progress";

/** What the card's button does. */
type EndingAction =
  | { kind: "retry"; label: string }
  /** Starts a new run that knows what this one got done. */
  | { kind: "continue"; label: string }
  /** Sends this as the user's message. */
  | { kind: "send"; label: string; message: string }
  | { kind: "model"; label: string }
  /** `billing`: only useful while billing is on. */
  | { kind: "link"; label: string; href: string; billing?: true };

const TRY_AGAIN: EndingAction = { kind: "retry", label: "Try again" };
const CONTINUE: EndingAction = { kind: "continue", label: "Continue" };
/** In place of the billing page while that has nothing to offer: the way on that the reason names too. */
const OWN_KEY: Extract<EndingAction, { kind: "link" }> = { kind: "link", label: "Use your own key", href: AI_PROVIDERS_SETTINGS_URL };

const CRASHED = "Something went wrong, so this run ended early. Files it already changed are kept.";

interface EndingRow {
  /** Unset: the reply gives the reason itself, and the card takes it over. */
  text?: string;
  /** The reply's note about the build says the same, so it is left out while the card is there. */
  replacesBuildNote?: true;
  action: EndingAction;
  /** With nothing done there is nothing to go on from: Try again instead. */
  needsProgress?: true;
}

const ROWS: Record<RunEnding | "stopped", EndingRow> = {
  stopped: { text: "This run was stopped. Files it already changed are kept.", action: CONTINUE, needsProgress: true },
  error: { action: CONTINUE, needsProgress: true },
  undone: { text: "The changes of this run were undone.", action: TRY_AGAIN },
  step_limit: {
    text: "This run reached its step limit, so the work may not be finished. Files it already changed are kept.",
    action: CONTINUE,
  },
  cut_off: { text: "The answer got too long for the model and was cut off.", action: CONTINUE },
  credits: { action: { kind: "link", label: "Get credits", href: BILLING_SETTINGS_URL, billing: true } },
  // The reply says which limit, and where to change it.
  run_limit: { action: { kind: "send", label: "Continue", message: "Continue where you stopped." } },
  account: { action: { kind: "link", label: "Open billing", href: BILLING_SETTINGS_URL, billing: true } },
  key: { action: { kind: "link", label: "Open AI providers", href: AI_PROVIDERS_SETTINGS_URL } },
  refused: { action: { kind: "model", label: "Pick another model" } },
  build_failed: {
    text: "The build check still finds errors, so the preview may not work yet.",
    replacesBuildNote: true,
    action: { kind: "send", label: "Fix the build", message: "Fix the errors the build check found." },
  },
  build_unverified: {
    text: "The build was not checked after the last changes, so the preview may not work yet.",
    replacesBuildNote: true,
    action: { kind: "send", label: "Check the build", message: "Check the build." },
  },
};

/** The last paragraph of a reply, about the build. */
const BUILD_NOTE = /(?:^|\n\n)\*\*Build check:\*\*[^\n]*$/;

/** The reason a run was refused or stopped is its reply's last paragraph, before a note about the build. */
const splitReason = (content: string) => {
  const [buildNote = ""] = BUILD_NOTE.exec(content) ?? [];
  const paragraphs = content.replace(BUILD_NOTE, "").split("\n\n");
  const reason = paragraphs.pop() ?? "";
  return { reason, rest: (paragraphs.join("\n\n") + buildNote).trim() };
};

/** A key's failure names the page to fix it on as a Markdown link, which is the card's button. */
const KEY_LINK = / Update it in \[[^\]]*\]\([^)]*\) and try again\./;

/**
 * What the card says and does under this reply, and what is left of the reply's
 * `content`, so nothing is said twice. Null for a run that finished, still goes
 * on, went in circles (it has its own card), or that no button can help.
 * `forgotten`: the agent's memory was cleared after this run, so it can't go on
 * from it, and gets the request again.
 */
export const endingCard = (
  message: Pick<Doc<"messages">, "status" | "content" | "stuck" | "ending" | "steps">,
  content = message.content,
  credits?: RunCredits,
  forgotten = false,
) => {
  if (message.status === "processing" || message.stuck) return null;
  const ending = endingOf(message) ?? (message.status === "cancelled" ? "stopped" : undefined);
  if (!ending || (ending === "build_unverified" && message.content.endsWith(BUILD_NOT_BUILT_NOTE))) return null;
  const { text, replacesBuildNote, needsProgress, action: usual } = ROWS[ending];
  const progress = progressOfReply(message);
  const action = (needsProgress && !progress) || (forgotten && usual.label === CONTINUE.label) ? TRY_AGAIN : usual;
  const done = progress && progressSummary(progress);
  if (text) return { text, done, rest: replacesBuildNote ? content.replace(BUILD_NOTE, "") : content, action };
  const { reason, rest } = splitReason(content);
  if (ending === "credits" && credits?.back) {
    return {
      text: progress
        ? "You ran out of credits before this run was done. You can go on now."
        : "You didn't have enough credits for this run. You can start it now.",
      done,
      rest,
      action: progress && !forgotten ? CONTINUE : TRY_AGAIN,
    };
  }
  if (reason === OUT_OF_CREDITS_REPLY && credits?.resetsAt) {
    return { text: `${reason} They reset ${formatResetTime(credits.resetsAt)}.`, done, rest, action };
  }
  return {
    text: !reason || reason === AGENT_FAILURE_MESSAGE ? CRASHED : reason.replace(KEY_LINK, ""),
    done,
    rest,
    action,
  };
};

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
  const action = wanted.kind === "link" && wanted.billing && !billingOn ? OWN_KEY : wanted;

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
          <Link href={action.href} onClick={() => "billing" in action && rememberProjectForBilling(projectId)}>{action.label}</Link>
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
