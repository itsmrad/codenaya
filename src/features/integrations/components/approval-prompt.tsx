"use client";

import React from "react";
import { toast } from "sonner";
import { LoaderIcon, ShieldAlertIcon } from "lucide-react";

import { convexErrorMessage, getAppError } from "@/lib/convex-error";
import { Button } from "@/components/ui/button";

import { useExpiryClock } from "../hooks/use-expiry-clock";
import {
  usePendingApprovals,
  useResolveApproval,
} from "../hooks/use-integrations";
import { providerName as nameOf } from "../provider-names";
import { PromptCard } from "./prompt-card";
import { Id } from "../../../../convex/_generated/dataModel";

/**
 * In-chat approval gate for destructive MCP tool calls.
 *
 * ## Why this sits in the transcript
 *
 * When the agent reaches a destructive tool it writes a `pending` row and then
 * blocks inside a durable step, polling that row for up to 15 minutes. If
 * nobody answers, the call is refused. So this prompt is not a nicety — it is
 * the only path by which an approved call ever runs, and it has to be visible
 * exactly while the user is sitting there waiting on the agent.
 *
 * ## Why the countdown is load-bearing
 *
 * The agent stops waiting at `expiresAt`. A button that still looks live after
 * that moment is worse than no button: the user would click Approve, get an
 * error (or worse, believe the action ran) after the agent had already given
 * up. The countdown therefore drives the controls, not just the copy — at zero
 * the actions are withdrawn and replaced with a plain expiry notice.
 *
 * `listPendingApprovals` reads no clock (a query isn't rerun as time passes),
 * so an expired row stays listed until the cron marks it expired. The local
 * clock is what makes the withdrawal immediate.
 */

/**
 * Derived from the hook rather than restated, so a schema change surfaces here
 * as a type error instead of a silently wrong field.
 */
type PendingApproval = NonNullable<
  ReturnType<typeof usePendingApprovals>
>[number];

interface ApprovalPromptProps {
  projectId: Id<"projects">;
}

export const ApprovalPrompt = ({ projectId }: ApprovalPromptProps) => {
  const approvals = usePendingApprovals(projectId);

  const now = useExpiryClock((approvals?.length ?? 0) > 0);

  // Loading (`undefined`) and empty both render nothing. This lives inside a
  // chat transcript, so a skeleton would flash on every query update and read
  // as noise rather than progress.
  if (!approvals || approvals.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2">
      {approvals.map((approval) => (
        <ApprovalCard key={approval._id} approval={approval} now={now} />
      ))}
    </div>
  );
};

interface ApprovalCardProps {
  approval: PendingApproval;
  now: number;
}

const ApprovalCard = ({ approval, now }: ApprovalCardProps) => {
  const resolveApproval = useResolveApproval();

  const [decisionInFlight, setDecisionInFlight] = React.useState<
    "approved" | "denied" | null
  >(null);
  const [expiredError, setExpiredError] = React.useState(false);

  // The query's name is missing while the web app is deployed ahead of Convex.
  const providerName: string =
    (approval as Partial<PendingApproval>).providerName ?? nameOf(approval.providerId) ?? approval.providerId;

  const isExpired = approval.expiresAt <= now || expiredError;
  const isBusy = decisionInFlight !== null;

  const handleDecision = async (decision: "approved" | "denied") => {
    setDecisionInFlight(decision);
    try {
      // The deadline passed mid-decision. That is a distinct outcome from a
      // failed write: "something went wrong" would leave the user retrying a
      // button that can never succeed.
      if ((await resolveApproval({ id: approval._id, decision })) === "expired") {
        setExpiredError(true);
        toast.error(
          "This request expired before it was answered — the agent stopped waiting. Ask again to retry."
        );
        return;
      }
      toast.success(
        decision === "approved"
          ? `Approved ${approval.toolName} — the agent will run it now`
          : `Denied ${approval.toolName}`
      );
    } catch (error: unknown) {
      if (getAppError(error)?.code === "CONFLICT") {
        toast.error("This request was already answered.");
      } else {
        toast.error(
          convexErrorMessage(
            error,
            "Unable to record your decision. Please try again."
          )
        );
      }
    } finally {
      setDecisionInFlight(null);
    }
  };

  return (
    <PromptCard
      id={approval._id}
      kind="approval"
      label={`Approval required for ${providerName} tool ${approval.toolName}`}
      title={
        <>
          {providerName} wants to run{" "}
          <span className="font-mono">{approval.toolName}</span>
        </>
      }
      note={`This runs against your real ${providerName} data, outside this project. It cannot be undone by editing a file or reverting a commit.`}
      detail={{ label: "Tool arguments", text: approval.argsPreview }}
      waiting="Waiting for your decision"
      lapsed="This request expired and the agent stopped waiting. Nothing ran. Ask again if you still want it."
      expiresAt={approval.expiresAt}
      now={now}
      isExpired={isExpired}
    >
      <div className="flex items-center gap-2 pt-0.5">
        {/* Deny leads and carries the calmer weight: refusing is the
            safe outcome, so it should not require deliberation. */}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isBusy}
          aria-label={`Deny ${approval.toolName}`}
          onClick={() => void handleDecision("denied")}
        >
          {decisionInFlight === "denied" ? (
            <>
              <LoaderIcon
                aria-hidden="true"
                className="size-3.5 animate-spin"
              />
              Denying...
            </>
          ) : (
            "Deny"
          )}
        </Button>

        {/* Approve is styled as the consequential action, not the
            happy path — it is the button that mutates real data. */}
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={isBusy}
          aria-label={`Approve and run ${approval.toolName}`}
          onClick={() => void handleDecision("approved")}
        >
          {decisionInFlight === "approved" ? (
            <>
              <LoaderIcon
                aria-hidden="true"
                className="size-3.5 animate-spin"
              />
              Approving...
            </>
          ) : (
            <>
              <ShieldAlertIcon aria-hidden="true" className="size-3.5" />
              Approve this run
            </>
          )}
        </Button>
      </div>
    </PromptCard>
  );
};
