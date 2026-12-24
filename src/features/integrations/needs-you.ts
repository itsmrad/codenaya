import type { FunctionReturnType } from "convex/server";

import { getAppError } from "@/lib/convex-error";

import { getProvider } from "./catalog";
import type { api } from "../../../convex/_generated/api";

/** The rules behind the "Needs you" list. */

export type WaitingApproval = FunctionReturnType<typeof api.integrations.listOwnPendingApprovals>[number];
export type ApprovalDecision = "approved" | "denied";
export type Outcome = ApprovalDecision | "expired" | "elsewhere";
export type NeedsYouItem = { row: WaitingApproval; closed?: "Answered" | "Expired"; note?: string };

/** Most question ids remembered in this browser, so a reload tells nobody twice. */
const MAX_SEEN = 200;

const NOTES: Record<Outcome, string> = {
  approved: "You approved it. The agent will run it now.",
  denied: "You denied it. Nothing ran.",
  expired: "The agent stopped waiting. Nothing ran.",
  elsewhere: "No longer waiting: it was answered somewhere else.",
};

export const providerName = (providerId: string) => getProvider(providerId)?.displayName ?? providerId;

/**
 * What the list shows, soonest deadline first. `held` keeps the rows of an open
 * list once the query drops them, so nothing moves under a second click.
 */
export function needsYouItems(
  rows: WaitingApproval[],
  {
    held,
    outcomes,
    inChat,
    now,
  }: {
    held: WaitingApproval[];
    outcomes: Record<string, Outcome>;
    inChat: ReadonlySet<string>;
    now: number;
  },
): NeedsYouItem[] {
  const live = new Set<string>(rows.map((row) => row._id));
  const byId = new Map([...held, ...rows].map((row) => [row._id, row]));
  return [...byId.values()]
    .filter((row) => !inChat.has(row._id))
    .sort((a, b) => a.expiresAt - b.expiresAt)
    .map((row) => {
      const outcome =
        outcomes[row._id] ?? (row.expiresAt <= now ? "expired" : live.has(row._id) ? undefined : "elsewhere");
      if (!outcome) return { row };
      return { row, closed: outcome === "expired" ? "Expired" : "Answered", note: NOTES[outcome] };
    });
}

/** Sends one answer from the list. Rejects when it was not recorded and can be tried again. */
export async function answerFromList(
  id: WaitingApproval["_id"],
  decision: ApprovalDecision,
  resolve: (args: { id: WaitingApproval["_id"]; decision: ApprovalDecision }) => Promise<"expired" | null>,
): Promise<Outcome> {
  try {
    return (await resolve({ id, decision })) === "expired" ? "expired" : decision;
  } catch (error) {
    if (getAppError(error)?.code === "CONFLICT") return "elsewhere";
    throw error;
  }
}

/**
 * One notification per new question, to a hidden tab whose owner turned them
 * on. Returns the ids to remember. The text never carries the tool's arguments.
 */
export function notifyNewApprovals(
  rows: WaitingApproval[],
  {
    seen,
    now,
    hidden,
    enabled,
    show,
  }: {
    seen: string[];
    now: number;
    hidden: boolean;
    enabled: boolean;
    show: (options: { tag: string; body: string }) => void;
  },
): string[] {
  const fresh = rows.filter((row) => row.expiresAt > now && !seen.includes(row._id));
  if (fresh.length === 0) return seen;
  if (hidden && enabled) {
    for (const row of fresh) {
      show({
        // Shared by every tab, so the browser keeps one.
        tag: `codenaya-approval-${row._id}`,
        body: `${row.projectName}: ${providerName(row.providerId)} is waiting for your approval.`,
      });
    }
  }
  return [...seen, ...fresh.map((row) => row._id)].slice(-MAX_SEEN);
}

/** What a screen reader should hear now, or null. Adds what it covers to `heard`. */
export function questionsToAnnounce(
  rows: WaitingApproval[],
  { heard, inChat, now }: { heard: Set<string>; inChat: ReadonlySet<string>; now: number },
): string | null {
  const fresh = rows.filter((row) => row.expiresAt > now && !heard.has(row._id));
  for (const row of fresh) heard.add(row._id);
  // The chat prompt announces its own.
  const unannounced = fresh.filter((row) => !inChat.has(row._id));
  if (unannounced.length === 0) return null;
  if (unannounced.length > 1) return `Needs you: ${unannounced.length} new questions are waiting.`;
  const [{ projectName, toolName }] = unannounced;
  return `Needs you: ${projectName} is waiting for your approval to run ${toolName}.`;
}
